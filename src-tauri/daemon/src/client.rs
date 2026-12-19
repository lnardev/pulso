//! A terminal on another machine, reached through a command such as `ssh`
//! running `pulso-daemon connect`. It reconnects by itself.

use std::io::Read;
use std::process::{Child, ChildStderr, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::Duration;

use serde::Serialize;

use crate::protocol::{
    receive, send, Answer, Call, Message, Notice, Request, SessionInfo, VERSION,
};
use crate::session::PtySink;

/// Input is cut to pieces well inside what a frame may carry.
const INPUT_CHUNK: usize = 64 * 1024;
const LAST_WORDS: Duration = Duration::from_millis(500);

#[derive(Debug, Clone, Copy)]
pub struct Timing {
    /// Longest silence tolerated while getting attached.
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
    /// A `create` has been sent, so the session may exist there.
    may_exist: bool,
    killed: bool,
    detached: bool,
    /// Cuts short the wait for the next attempt.
    hurry: bool,
    /// Nothing is left to do for the session.
    over: bool,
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
        let Some(outbox) = self.outbox.clone() else {
            return;
        };
        // A lost connection is noticed by its reader.
        let _ = outbox.send(self.call(request));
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
    changed: Condvar,
}

impl Shared {
    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn closed_unborn(&self) -> bool {
        let state = self.state();
        state.killed && !state.may_exist
    }

    /// Returns false once detached, else after the delay or when hurried.
    fn wait(&self, delay: Duration) -> bool {
        let (mut state, _) = self
            .changed
            .wait_timeout_while(self.state(), delay, |state| !state.detached && !state.hurry)
            .unwrap_or_else(PoisonError::into_inner);
        state.hurry = false;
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
        let state = State {
            size: (cols, rows),
            ..State::default()
        };
        Self::start(dial, id, state, timing, sink)
    }

    /// Like `open` for a session left running there: one that is gone is not
    /// started again. A size of `(0, 0)` leaves it the size it has.
    pub fn resume(
        dial: impl Fn() -> Command + Send + 'static,
        id: &str,
        cols: u16,
        rows: u16,
        timing: Timing,
        sink: impl RemoteSink,
    ) -> Self {
        let state = State {
            size: (cols, rows),
            may_exist: true,
            ..State::default()
        };
        Self::start(dial, id, state, timing, sink)
    }

    fn start(
        dial: impl Fn() -> Command + Send + 'static,
        id: &str,
        state: State,
        timing: Timing,
        sink: impl RemoteSink,
    ) -> Self {
        // Already there, so never to be created.
        let created = state.may_exist;
        let shared = Arc::new(Shared {
            id: id.to_string(),
            state: Mutex::new(state),
            changed: Condvar::new(),
        });
        let worker = Arc::clone(&shared);
        thread::spawn(move || {
            keep_attached(&worker, &dial, created, timing, &sink);
            worker.state().over = true;
            worker.changed.notify_all();
        });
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
        state.hurry = true;
        state.tell(Request::Kill { id });
        self.shared.changed.notify_all();
    }

    /// Waits for the client to be done with the session, as it is once a kill
    /// has been confirmed. Returns false if `limit` passes first.
    pub fn wait_finished(&self, limit: Duration) -> bool {
        let (state, _) = self
            .shared
            .changed
            .wait_timeout_while(self.shared.state(), limit, |state| !state.over)
            .unwrap_or_else(PoisonError::into_inner);
        state.over
    }

    /// Stops the command and leaves the session running, as when the app closes.
    pub fn detach(&self) {
        let mut state = self.shared.state();
        state.detached = true;
        state.end_transport();
        self.shared.changed.notify_all();
    }
}

/// The sessions the daemon reached by `command` holds. Gives up, and ends the
/// command, after `patience`.
pub fn list(mut command: Command, patience: Duration) -> Result<Vec<SessionInfo>, String> {
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;
    let (Some(input), Some(output), Some(errors)) =
        (child.stdin.take(), child.stdout.take(), child.stderr.take())
    else {
        return Err("the command has no pipes".to_string());
    };
    let errors = last_words(errors);
    let (done, waiting) = channel::<()>();
    let reaper = thread::spawn(move || {
        // Either the answer is in or it took too long: the command ends.
        let _ = waiting.recv_timeout(patience);
        let _ = child.kill();
        let _ = child.wait();
    });
    let found = ask_for_list(input, output);
    drop(done);
    // It only kills and waits, so it cannot have panicked.
    let _ = reaper.join();
    found.map_err(|reason| explain(&errors, reason))
}

fn ask_for_list(
    mut input: ChildStdin,
    mut output: ChildStdout,
) -> Result<Vec<SessionInfo>, String> {
    let requests = [Request::Hello { version: VERSION }, Request::List];
    for (seq, request) in (1..).zip(requests) {
        send(&mut input, &Message::Control(Call { seq, request }))
            .map_err(|error| error.to_string())?;
    }
    loop {
        let message = receive::<Notice>(&mut output)
            .ok()
            .flatten()
            .ok_or("connection lost")?;
        match message {
            Message::Control(Notice::Reply {
                result: Err(reason),
                ..
            }) => return Err(reason),
            Message::Control(Notice::Reply {
                result: Ok(Answer::Sessions(sessions)),
                ..
            }) => return Ok(sessions),
            _ => {}
        }
    }
}

fn keep_attached(
    shared: &Arc<Shared>,
    dial: &dyn Fn() -> Command,
    mut created: bool,
    timing: Timing,
    sink: &dyn RemoteSink,
) {
    let mut delay = timing.first_retry;
    loop {
        // Closed before it could exist there: there is nothing to kill.
        if shared.closed_unborn() {
            return sink.exit();
        }
        let Some((mut connection, errors)) = Connection::open(shared, dial, sink) else {
            return;
        };
        let ended = connection.run(&mut created, timing.handshake, || {
            delay = timing.first_retry;
        });
        shared.state().end_transport();
        if shared.state().detached {
            return;
        }
        match ended {
            Ok(()) => return sink.exit(),
            Err(Stop::Failed(reason)) => return sink.link(Link::Failed(reason)),
            Err(Stop::Lost(reason)) => sink.link(Link::Reconnecting(explain(&errors, reason))),
        }
        if !shared.wait(delay) {
            return;
        }
        delay = timing.after(delay);
    }
}

/// What the command said about the loss, when it said anything.
fn explain(errors: &Receiver<String>, reason: String) -> String {
    let said = errors.recv_timeout(LAST_WORDS).unwrap_or_default();
    if said.is_empty() {
        reason
    } else {
        said
    }
}

/// Cuts the transport after `limit` without a word through the returned sender;
/// dropping it calls the watch off.
fn give_up_after(shared: &Arc<Shared>, limit: Duration) -> Sender<()> {
    let (heard, silence) = channel::<()>();
    let shared = Arc::clone(shared);
    thread::spawn(move || loop {
        match silence.recv_timeout(limit) {
            Ok(()) => {}
            Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {
                shared.state().end_transport();
                break;
            }
        }
    });
    heard
}

/// Starts the command, unless detached, and keeps it where `detach` finds it.
fn start_transport(
    shared: &Shared,
    dial: &dyn Fn() -> Command,
) -> Option<std::io::Result<(ChildStdin, ChildStdout, ChildStderr)>> {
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
        Err(error) => return Some(Err(error)),
    };
    let pipes = (
        child.stdin.take()?,
        child.stdout.take()?,
        child.stderr.take()?,
    );
    state.transport = Some(child);
    Some(Ok(pipes))
}

/// Writes on its own thread, so a stuck link never holds up the caller.
fn start_writer(mut input: ChildStdin) -> Sender<Message<Call>> {
    let (outbox, pending) = channel::<Message<Call>>();
    thread::spawn(move || {
        for message in pending {
            if send(&mut input, &message).is_err() {
                break;
            }
        }
    });
    outbox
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
    shared: &'a Arc<Shared>,
    sink: &'a dyn RemoteSink,
    reader: ChildStdout,
    outbox: Sender<Message<Call>>,
    /// The session was created by this connection, so nothing in it is old.
    fresh: bool,
    /// History still arriving, and its full length.
    history: Option<(usize, Vec<u8>)>,
    exited: bool,
    taken_over: bool,
    /// Told of each message while the silence watch is on.
    heard: Option<Sender<()>>,
}

impl<'a> Connection<'a> {
    /// `None` once detached. A command that cannot start is not retried.
    fn open(
        shared: &'a Arc<Shared>,
        dial: &dyn Fn() -> Command,
        sink: &'a dyn RemoteSink,
    ) -> Option<(Self, Receiver<String>)> {
        let (input, reader, errors) = match start_transport(shared, dial)? {
            Ok(pipes) => pipes,
            Err(error) => {
                sink.link(Link::Failed(error.to_string()));
                return None;
            }
        };
        let connection = Self {
            shared,
            sink,
            reader,
            outbox: start_writer(input),
            fresh: false,
            history: None,
            exited: false,
            taken_over: false,
            heard: None,
        };
        Some((connection, last_words(errors)))
    }

    /// Gets attached, stays until the session ends and has the daemon forget
    /// it. Returns once the session is over or has been killed there.
    fn run(
        &mut self,
        created: &mut bool,
        patience: Duration,
        attached: impl FnOnce(),
    ) -> Result<(), Stop> {
        self.heard = Some(give_up_after(self.shared, patience));
        self.greet()?;
        self.create_once(created)?;
        if self.shared.state().killed {
            return self.kill_there();
        }
        self.attach()?;
        self.heard = None;
        attached();
        while !self.exited {
            self.next()?;
        }
        self.heard = Some(give_up_after(self.shared, patience));
        // The end has been received, so the daemon may forget the session. If
        // the user closed it, that must be confirmed, else it is tried again.
        let forgotten = self.kill_there();
        if self.shared.state().killed {
            forgotten
        } else {
            Ok(())
        }
    }

    fn greet(&mut self) -> Result<(), Stop> {
        self.ask(Request::Hello { version: VERSION })?
            .map(drop)
            .map_err(Stop::Failed)
    }

    fn create_once(&mut self, created: &mut bool) -> Result<(), Stop> {
        if *created {
            return Ok(());
        }
        let mut state = self.shared.state();
        state.may_exist = true;
        let (cols, rows) = state.size;
        drop(state);
        let create = Request::Create {
            id: self.shared.id.clone(),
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
        Ok(())
    }

    /// Any reply will do: an unknown session is one already gone.
    fn kill_there(&mut self) -> Result<(), Stop> {
        let id = self.shared.id.clone();
        self.ask(Request::Kill { id }).map(drop)
    }

    fn attach(&mut self) -> Result<(), Stop> {
        let id = self.shared.id.clone();
        if self.ask(Request::Attach { id: id.clone() })?.is_err() {
            // The machine restarted: the session is over.
            self.exited = true;
            return Ok(());
        }
        let mut state = self.shared.state();
        let (cols, rows) = state.size;
        state.outbox = Some(self.outbox.clone());
        if (cols, rows) != (0, 0) {
            state.tell(Request::Resize {
                id: id.clone(),
                cols,
                rows,
            });
        }
        // Closed while attaching, when there was nowhere to send it.
        if state.killed {
            state.tell(Request::Kill { id });
        }
        drop(state);
        self.sink.link(Link::Connected);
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
        if let Some(heard) = &self.heard {
            // The watch has already fired if this fails.
            let _ = heard.send(());
        }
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
