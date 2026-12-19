use std::collections::HashMap;
use std::ffi::OsString;
use std::fs::File;
use std::io::{Read, Write};
use std::os::fd::BorrowedFd;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, sync_channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};

const FALLBACK_SHELL: &str = "/bin/sh";
const CHILD_POLL: Duration = Duration::from_millis(50);
const OUTPUT_DRAIN: Duration = Duration::from_millis(500);
pub const READ_SIZE: usize = 8 * 1024;
const QUEUED_READS: usize = 64;
pub const MAX_BATCH: usize = 64 * 1024;
/// Unacknowledged output above this pauses the session, until it falls below the low mark.
pub const HIGH_WATERMARK: usize = 512 * 1024;
const LOW_WATERMARK: usize = 128 * 1024;

pub trait PtySink: Send + Sync + 'static {
    fn output(&self, bytes: Vec<u8>);
    fn exit(&self);
}

#[derive(Default, PartialEq)]
enum Mode {
    #[default]
    Throttled,
    Draining,
    Closed,
}

#[derive(Default)]
struct FlowState {
    unacked: usize,
    paused: bool,
    mode: Mode,
    last_output: Option<Instant>,
}

/// Holds output back while the frontend is behind, so it cannot pile up in memory.
#[derive(Default)]
struct Flow {
    state: Mutex<FlowState>,
    changed: Condvar,
}

impl Flow {
    fn state(&self) -> MutexGuard<'_, FlowState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Blocks while paused. Returns false once nothing more should be sent.
    fn wait_for_room(&self) -> bool {
        let state = self
            .changed
            .wait_while(self.state(), |s| s.mode == Mode::Throttled && s.paused)
            .unwrap_or_else(PoisonError::into_inner);
        state.mode != Mode::Closed
    }

    fn sent(&self, bytes: usize) {
        let mut state = self.state();
        state.unacked += bytes;
        state.paused |= state.unacked >= HIGH_WATERMARK;
        state.last_output = Some(Instant::now());
    }

    fn ack(&self, bytes: usize) {
        let mut state = self.state();
        state.unacked = state.unacked.saturating_sub(bytes);
        state.paused &= state.unacked > LOW_WATERMARK;
        self.changed.notify_all();
    }

    fn quiet_for(&self) -> Option<Duration> {
        self.state().last_output.map(|at| at.elapsed())
    }

    /// Lets the remaining output through once the shell has ended.
    fn release(&self) {
        let mut state = self.state();
        if state.mode == Mode::Throttled {
            state.mode = Mode::Draining;
        }
        self.changed.notify_all();
    }

    fn close(&self) {
        self.state().mode = Mode::Closed;
        self.changed.notify_all();
    }
}

struct Session {
    generation: u64,
    master: Box<dyn MasterPty + Send>,
    input: Sender<Vec<u8>>,
    /// Dropping it tells the supervisor thread to kill the shell.
    _alive: Sender<()>,
    flow: Arc<Flow>,
}

impl Drop for Session {
    fn drop(&mut self) {
        self.flow.close();
    }
}

type Registry = Arc<Mutex<HashMap<String, Session>>>;

/// What is running in front of one terminal.
pub struct Foreground {
    pub session_id: String,
    /// Leader of the terminal's foreground process group.
    pub pid: i32,
    /// Time since the last output; `None` before any.
    pub quiet: Option<Duration>,
}

/// What a new session runs.
pub struct Launch<'a> {
    pub shell: &'a str,
    pub cwd: &'a Path,
    pub cols: u16,
    pub rows: u16,
    /// Told to the terminal before anything the shell says.
    pub notice: Option<String>,
    /// Variables to set for the shell, or to remove with `None`.
    pub env: Vec<(&'static str, Option<OsString>)>,
}

/// The terminals that are running, by id.
#[derive(Default)]
pub struct Sessions {
    open: Registry,
    next_generation: AtomicU64,
}

impl Sessions {
    pub fn foreground(&self) -> Vec<Foreground> {
        lock(&self.open)
            .iter()
            .filter_map(|(id, session)| {
                Some(Foreground {
                    session_id: id.clone(),
                    pid: session.master.process_group_leader()?,
                    quiet: session.flow.quiet_for(),
                })
            })
            .collect()
    }

    pub fn spawn(&self, id: &str, launch: Launch, sink: impl PtySink) -> Result<(), String> {
        if !is_valid_id(id) {
            return Err("invalid session id".into());
        }
        if !launch.cwd.is_dir() {
            return Err(format!(
                "directory does not exist: {}",
                launch.cwd.display()
            ));
        }

        let mut sessions = lock(&self.open);
        if sessions.contains_key(id) {
            return Err("session already exists".into());
        }

        let pty = native_pty_system()
            .openpty(size(launch.cols, launch.rows))
            .map_err(|error| error.to_string())?;
        let reader = pty
            .master
            .try_clone_reader()
            .map_err(|error| error.to_string())?;
        let writer = input_handle(pty.master.as_ref())?;
        let child = pty
            .slave
            .spawn_command(shell_command(&launch))
            .map_err(|error| error.to_string())?;

        let input = spawn_writer(writer);
        let flow = Arc::new(Flow::default());
        let sink: Arc<dyn PtySink> = Arc::new(sink);
        // Sent before the reader starts, so it precedes the shell's own output.
        if let Some(notice) = launch.notice {
            sink.output(notice.into_bytes());
        }
        let drained = stream_output(reader, Arc::clone(&sink), Arc::clone(&flow));

        let generation = self.next_generation.fetch_add(1, Ordering::Relaxed);
        let (alive, alive_signal) = channel();
        sessions.insert(
            id.to_string(),
            Session {
                generation,
                master: pty.master,
                input,
                _alive: alive,
                flow: Arc::clone(&flow),
            },
        );

        let registry = Arc::clone(&self.open);
        let id = id.to_string();
        supervise(child, alive_signal, drained, flow, move || {
            let mut sessions = lock(&registry);
            if sessions
                .get(&id)
                .is_some_and(|s| s.generation == generation)
            {
                sessions.remove(&id);
            }
            drop(sessions);
            sink.exit();
        });
        Ok(())
    }

    pub fn write(&self, id: &str, data: &str) -> Result<(), String> {
        lock(&self.open)
            .get(id)
            .ok_or("unknown session")?
            .input
            .send(data.as_bytes().to_vec())
            .map_err(|_| "session is closed".to_string())
    }

    /// Reports output the frontend has finished processing.
    pub fn ack(&self, id: &str, bytes: usize) -> Result<(), String> {
        lock(&self.open)
            .get(id)
            .ok_or("unknown session")?
            .flow
            .ack(bytes);
        Ok(())
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        lock(&self.open)
            .get(id)
            .ok_or("unknown session")?
            .master
            .resize(size(cols, rows))
            .map_err(|error| error.to_string())
    }

    pub fn kill(&self, id: &str) -> Result<(), String> {
        lock(&self.open)
            .remove(id)
            .map(drop)
            .ok_or_else(|| "unknown session".to_string())
    }
}

pub fn resolve_shell(configured: Option<&str>) -> String {
    configured
        .filter(|path| Path::new(path).is_file())
        .unwrap_or(FALLBACK_SHELL)
        .to_string()
}

fn lock(sessions: &Registry) -> MutexGuard<'_, HashMap<String, Session>> {
    sessions.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Ids become part of event names, which Tauri restricts to these characters.
pub fn is_valid_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows,
        cols,
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn shell_command(launch: &Launch) -> CommandBuilder {
    let mut command = CommandBuilder::new(launch.shell);
    // Login shell: apps launched from the desktop do not inherit the user's PATH.
    command.arg("-l");
    command.cwd(launch.cwd);
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    for (key, value) in &launch.env {
        match value {
            Some(value) => command.env(key, value),
            None => command.env_remove(key),
        }
    }
    let has_locale = ["LC_ALL", "LC_CTYPE", "LANG"]
        .iter()
        .any(|key| std::env::var_os(key).is_some());
    if !has_locale {
        command.env("LANG", "en_US.UTF-8");
    }
    command
}

/// A plain handle on the master side. portable-pty's own writer types Enter and
/// Ctrl-D into the terminal when dropped, which a running program would read.
fn input_handle(master: &dyn MasterPty) -> Result<File, String> {
    let raw = master
        .as_raw_fd()
        .ok_or("terminal has no file descriptor")?;
    // SAFETY: `master` owns `raw` and stays borrowed while it is duplicated.
    let borrowed = unsafe { BorrowedFd::borrow_raw(raw) };
    borrowed
        .try_clone_to_owned()
        .map(File::from)
        .map_err(|error| error.to_string())
}

fn spawn_writer(mut writer: File) -> Sender<Vec<u8>> {
    let (input, pending) = channel::<Vec<u8>>();
    thread::spawn(move || {
        for data in pending {
            if writer.write_all(&data).is_err() {
                break;
            }
        }
    });
    input
}

fn emit_batches(pending: &Receiver<Vec<u8>>, sink: &dyn PtySink, flow: &Flow) {
    while let Ok(mut batch) = pending.recv() {
        if !flow.wait_for_room() {
            break;
        }
        // Reads that queued up meanwhile leave as one event.
        while batch.len() < MAX_BATCH {
            let Ok(more) = pending.try_recv() else { break };
            batch.extend(more);
        }
        flow.sent(batch.len());
        sink.output(batch);
    }
}

/// Reads on one thread and emits on another. The returned channel disconnects
/// once the last batch is out.
fn stream_output(
    mut reader: Box<dyn Read + Send>,
    sink: Arc<dyn PtySink>,
    flow: Arc<Flow>,
) -> Receiver<()> {
    let (chunks, pending) = sync_channel::<Vec<u8>>(QUEUED_READS);
    thread::spawn(move || {
        let mut buffer = [0u8; READ_SIZE];
        while let Ok(count @ 1..) = reader.read(&mut buffer) {
            if chunks.send(buffer[..count].to_vec()).is_err() {
                break;
            }
        }
    });

    let (drained, drain_signal) = channel::<()>();
    thread::spawn(move || {
        let _drained = drained;
        emit_batches(&pending, sink.as_ref(), &flow);
    });
    drain_signal
}

fn supervise(
    mut child: Box<dyn Child + Send + Sync>,
    alive: Receiver<()>,
    drained: Receiver<()>,
    flow: Arc<Flow>,
    on_exit: impl FnOnce() + Send + 'static,
) {
    thread::spawn(move || {
        while let Err(RecvTimeoutError::Timeout) = alive.recv_timeout(CHILD_POLL) {
            if !matches!(child.try_wait(), Ok(None)) {
                break;
            }
        }
        if matches!(child.try_wait(), Ok(None)) {
            // Sends SIGHUP, then SIGKILL if the shell ignores it.
            let _ = child.kill();
        }
        let _ = child.wait();
        flow.release();
        // Background jobs can keep the terminal open, so the drain is bounded.
        let _ = drained.recv_timeout(OUTPUT_DRAIN);
        flow.close();
        on_exit();
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{channel, Sender};
    use std::time::{Duration, Instant};

    const TIMEOUT: Duration = Duration::from_secs(5);

    enum Event {
        Output(Vec<u8>),
        Exit,
    }

    impl PtySink for Sender<Event> {
        fn output(&self, bytes: Vec<u8>) {
            let _ = self.send(Event::Output(bytes));
        }
        fn exit(&self) {
            let _ = self.send(Event::Exit);
        }
    }

    #[test]
    fn a_session_runs_with_what_it_was_launched_with() {
        let sessions = Sessions::default();
        let (sink, events) = channel();
        let cwd = std::env::temp_dir().canonicalize().expect("temp");
        // Cargo sets this for every test run, so it is there to be removed.
        assert!(std::env::var_os("CARGO_PKG_NAME").is_some());
        let launch = Launch {
            shell: "/bin/sh",
            cwd: &cwd,
            cols: 91,
            rows: 33,
            notice: Some("opening words\r\n".to_string()),
            env: vec![
                ("PULSO_ADDED", Some("here".into())),
                ("CARGO_PKG_NAME", None),
            ],
        };

        sessions.spawn("a", launch, sink).expect("spawn");
        sessions
            .write(
                "a",
                "echo \"[$PULSO_ADDED|$CARGO_PKG_NAME|$TERM]\"; pwd; stty size; exit\n",
            )
            .expect("write");

        let deadline = Instant::now() + TIMEOUT;
        let mut seen = String::new();
        loop {
            match events.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
                Ok(Event::Output(bytes)) => seen.push_str(&String::from_utf8_lossy(&bytes)),
                Ok(Event::Exit) => break,
                Err(error) => panic!("no exit: {error}, saw {seen:?}"),
            }
        }
        for expected in [
            "opening words",
            "[here||xterm-256color]",
            "33 91",
            cwd.to_str().expect("utf-8"),
        ] {
            assert!(seen.contains(expected), "no {expected:?} in {seen:?}");
        }
        assert_eq!(sessions.write("a", "x"), Err("unknown session".to_string()));
    }
}
