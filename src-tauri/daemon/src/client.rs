//! A terminal on another machine, reached through a command such as `ssh`
//! running `pulso-daemon connect`. It reconnects by itself.

use std::io::Read;
use std::process::{Child, ChildStdout, Command, Stdio};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::Duration;

use serde::Serialize;

use crate::protocol::{receive, send, Answer, Call, Message, Notice, Request, VERSION};
use crate::session::PtySink;

/// Input is cut to pieces well inside what a frame may carry.
const INPUT_CHUNK: usize = 64 * 1024;
const LAST_WORDS: Duration = Duration::from_millis(500);

#[derive(Debug, Clone, Copy)]
pub struct Timing {
    /// To go from starting the command to being attached.
    pub handshake: Duration,
    pub first_retry: Duration,
    pub longest_retry: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            handshake: Duration::from_secs(20),
            first_retry: Duration::from_secs(1),
            longest_retry: Duration::from_secs(30),
        }
    }
}

impl Timing {
    fn after(&self, delay: Duration) -> Duration {
        (delay * 2).min(self.longest_retry)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "state", content = "reason", rename_all = "camelCase")]
pub enum Link {
    Connected,
    /// Lost for the given reason; another attempt is coming.
    Reconnecting(String),
    /// Given up, since trying again would not help.
    Failed(String),
}

pub trait RemoteSink: PtySink {
    /// Replaces what the terminal shows. It is old output: it is not to be
    /// acknowledged, nor answered where it asks the terminal something.
    fn history(&self, bytes: Vec<u8>);
    fn link(&self, link: Link);
}

/// Why an attempt ended with the session still alive.
enum Stop {
    Lost(String),
    Failed(String),
}

#[derive(Default)]
struct State {
    /// Present only while attached.
    outbox: Option<Sender<Message<Call>>>,
    transport: Option<Child>,
    size: (u16, u16),
    seq: u64,
    killed: bool,
    detached: bool,
}

impl State {
    fn call(&mut self, request: Request) -> Message<Call> {
        self.seq += 1;
        Message::Control(Call {
            seq: self.seq,
            request,
        })
    }

    /// Sends if attached; otherwise the next attach settles it.
    fn tell(&mut self, request: Request) {
        let call = self.call(request);
        if let Some(outbox) = &self.outbox {
            // A lost connection is noticed by its reader.
            let _ = outbox.send(call);
        }
    }

    /// Kills the command and waits for it, so none is ever left behind.
    fn end_transport(&mut self) {
        self.outbox = None;
        if let Some(mut child) = self.transport.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

struct Shared {
    id: String,
    state: Mutex<State>,
    detaching: Condvar,
}

impl Shared {
    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Returns false once detached, else after the delay.
    fn wait(&self, delay: Duration) -> bool {
        let (state, _) = self
            .detaching
            .wait_timeout_while(self.state(), delay, |state| !state.detached)
            .unwrap_or_else(PoisonError::into_inner);
        !state.detached
    }
}

pub struct RemoteSession {
    shared: Arc<Shared>,
}

impl RemoteSession {
    /// Creates the session `id` there, without waiting for the connection.
    /// Dropping the handle leaves it running; see `kill` and `detach`.
    pub fn open(
        dial: impl Fn() -> Command + Send + 'static,
        id: &str,
        cols: u16,
        rows: u16,
        timing: Timing,
        sink: impl RemoteSink,
    ) -> Self {
        let shared = Arc::new(Shared {
            id: id.to_string(),
            state: Mutex::new(State {
                size: (cols, rows),
                ..State::default()
            }),
            detaching: Condvar::new(),
        });
        let worker = Arc::clone(&shared);
        thread::spawn(move || keep_attached(&worker, &dial, timing, &sink));
        Self { shared }
    }

    /// Fails while not attached: input typed blind must not run later.
    pub fn write(&self, data: &str) -> Result<(), String> {
        let state = self.shared.state();
        let outbox = state.outbox.as_ref().ok_or("not connected")?;
        for chunk in data.as_bytes().chunks(INPUT_CHUNK) {
            let message = Message::Data {
                id: self.shared.id.clone(),
                bytes: chunk.to_vec(),
            };
            outbox.send(message).map_err(|_| "not connected")?;
        }
        Ok(())
    }

    pub fn ack(&self, bytes: usize) {
        let id = self.shared.id.clone();
        self.shared.state().tell(Request::Ack { id, bytes });
    }

    pub fn resize(&self, cols: u16, rows: u16) {
        let id = self.shared.id.clone();
        let mut state = self.shared.state();
        state.size = (cols, rows);
        state.tell(Request::Resize { id, cols, rows });
    }

    /// Ends the session there, now or as soon as the connection is back.
    pub fn kill(&self) {
        let id = self.shared.id.clone();
        let mut state = self.shared.state();
        state.killed = true;
        state.tell(Request::Kill { id });
    }

    /// Stops the command and leaves the session running, as when the app closes.
    pub fn detach(&self) {
        let mut state = self.shared.state();
        state.detached = true;
        state.end_transport();
        self.shared.detaching.notify_all();
    }
}

fn keep_attached(
    shared: &Arc<Shared>,
    dial: &dyn Fn() -> Command,
    timing: Timing,
    sink: &dyn RemoteSink,
) {
    let mut created = false;
    let mut delay = timing.first_retry;
    loop {
        // Closed before it ever got there: there is nothing to kill.
        if shared.state().killed && !created {
            return sink.exit();
        }
        let Some((mut connection, errors)) = Connection::open(shared, dial, sink) else {
            return;
        };
        let watchdog = give_up_after(shared, timing.handshake);
        let attached = connection.attach(&mut created);
        drop(watchdog);
        let ended = attached.and_then(|()| {
            if connection.exited {
                return Ok(());
            }
            delay = timing.first_retry;
            connection.stay()
        });
        if connection.exited || ended.is_ok() {
            // It has been received, so the daemon may forget it.
            let _ = connection.ask(Request::Kill {
                id: shared.id.clone(),
            });
        }
        shared.state().end_transport();
        if shared.state().detached {
            return;
        }
        match ended {
            Ok(()) => return sink.exit(),
            Err(Stop::Failed(reason)) => return sink.link(Link::Failed(reason)),
            Err(Stop::Lost(reason)) => {
                let said = errors.recv_timeout(LAST_WORDS).unwrap_or_default();
                let reason = if said.is_empty() { reason } else { said };
                sink.link(Link::Reconnecting(reason));
            }
        }
        if !shared.wait(delay) {
            return;
        }
        delay = timing.after(delay);
    }
}

/// Cuts the transport unless the returned guard is dropped in time.
fn give_up_after(shared: &Arc<Shared>, limit: Duration) -> Sender<()> {
    let (guard, dropped) = channel::<()>();
    let shared = Arc::clone(shared);
    thread::spawn(move || {
        if dropped.recv_timeout(limit) == Err(RecvTimeoutError::Timeout) {
            shared.state().end_transport();
        }
    });
    guard
}

/// The last line the command complained with, once it ends.
fn last_words(mut pipe: impl Read + Send + 'static) -> Receiver<String> {
    let (sender, receiver) = channel();
    thread::spawn(move || {
        let mut said = Vec::new();
        // Whatever arrived before a failure is still worth telling.
        let _ = pipe.read_to_end(&mut said);
        let said = String::from_utf8_lossy(&said);
        let _ = sender.send(said.trim().lines().last().unwrap_or_default().to_string());
    });
    receiver
}

/// One run of the command, from greeting to loss.
struct Connection<'a> {
    shared: &'a Shared,
    sink: &'a dyn RemoteSink,
    reader: ChildStdout,
    outbox: Sender<Message<Call>>,
    /// The session was created by this connection, so nothing in it is old.
    fresh: bool,
    /// History still arriving, and its full length.
    history: Option<(usize, Vec<u8>)>,
    exited: bool,
    taken_over: bool,
}

impl<'a> Connection<'a> {
    /// `None` once detached. A command that cannot start counts as lost.
    fn open(
        shared: &'a Shared,
        dial: &dyn Fn() -> Command,
        sink: &'a dyn RemoteSink,
    ) -> Option<(Self, Receiver<String>)> {
        let mut state = shared.state();
        if state.detached {
            return None;
        }
        let spawned = dial()
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn();
        let mut child = match spawned {
            Ok(child) => child,
            Err(error) => {
                drop(state);
                sink.link(Link::Failed(error.to_string()));
                return None;
            }
        };
        let (mut input, reader, errors) = (
            child.stdin.take()?,
            child.stdout.take()?,
            child.stderr.take()?,
        );
        state.transport = Some(child);
        drop(state);

        let (outbox, pending) = channel::<Message<Call>>();
        thread::spawn(move || {
            for message in pending {
                if send(&mut input, &message).is_err() {
                    break;
                }
            }
        });
        let connection = Self {
            shared,
            sink,
            reader,
            outbox,
            fresh: false,
            history: None,
            exited: false,
            taken_over: false,
        };
        Some((connection, last_words(errors)))
    }

    /// Greets, creates the session the first time, and attaches to it.
    fn attach(&mut self, created: &mut bool) -> Result<(), Stop> {
        self.ask(Request::Hello { version: VERSION })?
            .map_err(Stop::Failed)?;
        let id = self.shared.id.clone();
        if !*created {
            let (cols, rows) = self.shared.state().size;
            let create = Request::Create {
                id: id.clone(),
                cwd: None,
                cols,
                rows,
            };
            match self.ask(create)? {
                Ok(_) => self.fresh = true,
                // Made by an attempt whose reply never arrived.
                Err(reason) if reason == "session already exists" => {}
                Err(reason) => return Err(Stop::Failed(reason)),
            }
            *created = true;
        }
        if self.shared.state().killed {
            self.exited = true;
            return Ok(());
        }
        if self.ask(Request::Attach { id: id.clone() })?.is_err() {
            // The machine restarted: the session is over.
            self.exited = true;
            return Ok(());
        }
        let mut state = self.shared.state();
        let (cols, rows) = state.size;
        state.outbox = Some(self.outbox.clone());
        state.tell(Request::Resize { id, cols, rows });
        drop(state);
        self.sink.link(Link::Connected);
        Ok(())
    }

    /// Passes output on until the session ends.
    fn stay(&mut self) -> Result<(), Stop> {
        while !self.exited {
            self.next()?;
        }
        Ok(())
    }

    fn ask(&mut self, request: Request) -> Result<Result<Answer, String>, Stop> {
        let call = self.shared.state().call(request);
        let Message::Control(Call { seq, .. }) = &call else {
            return Err(Stop::Lost("not a call".to_string()));
        };
        let seq = *seq;
        self.outbox
            .send(call)
            .map_err(|_| Stop::Lost("connection lost".to_string()))?;
        loop {
            match self.next()? {
                Some((answered, result)) if answered == seq => return Ok(result),
                _ => {}
            }
        }
    }

    /// Takes one message in; returns the reply if that is what it was.
    fn next(&mut self) -> Result<Option<(u64, Result<Answer, String>)>, Stop> {
        let message = receive::<Notice>(&mut self.reader)
            .ok()
            .flatten()
            .ok_or_else(|| Stop::Lost("connection lost".to_string()))?;
        match message {
            Message::Control(Notice::Reply { seq, result }) => return Ok(Some((seq, result))),
            Message::Control(Notice::Attached { history, .. }) => self.expect(history),
            Message::Control(Notice::Exit { .. }) => self.exited = true,
            Message::Control(Notice::Detached { .. }) => self.taken_over = true,
            Message::Data { bytes, .. } => self.pass_on(bytes),
        }
        if self.taken_over {
            return Err(Stop::Failed("opened somewhere else".to_string()));
        }
        Ok(None)
    }

    fn expect(&mut self, length: usize) {
        if self.fresh {
            return;
        }
        if length == 0 {
            self.sink.history(Vec::new());
        } else {
            self.history = Some((length, Vec::new()));
        }
    }

    fn pass_on(&mut self, bytes: Vec<u8>) {
        match &mut self.history {
            None => self.sink.output(bytes),
            Some((length, held)) => {
                held.extend(bytes);
                if held.len() >= *length {
                    let whole = std::mem::take(held);
                    self.history = None;
                    self.sink.history(whole);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_wait_doubles_up_to_half_a_minute() {
        let timing = Timing::default();
        let waits: Vec<u64> =
            std::iter::successors(Some(timing.first_retry), |delay| Some(timing.after(*delay)))
                .map(|delay| delay.as_secs())
                .take(7)
                .collect();
        assert_eq!(waits, [1, 2, 4, 8, 16, 30, 30]);
    }
}
