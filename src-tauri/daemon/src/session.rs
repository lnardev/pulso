use std::collections::HashMap;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, sync_channel, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};

#[cfg(unix)]
const FALLBACK_SHELL: &str = "/bin/sh";
#[cfg(windows)]
const FALLBACK_SHELL: &str = "cmd.exe";
/// The end of the output tells when a shell ends. Looking is the fallback, for a
/// job that keeps the terminal open. Windows may never close the output.
const CHILD_POLL: Duration = Duration::from_millis(if cfg!(windows) { 250 } else { 1000 });
/// The output closes a moment before the shell can be reaped.
const REAP_POLL: Duration = Duration::from_millis(5);
const REAP_LOOKS: u32 = 100;
const OUTPUT_DRAIN: Duration = Duration::from_millis(500);
const READ_SIZE: usize = 8 * 1024;
const QUEUED_READS: usize = 64;
const MAX_ID: usize = 64;
const MAX_BATCH: usize = 64 * 1024;
/// Unacknowledged output above this pauses the session, until it falls below the low mark.
const HIGH_WATERMARK: usize = 512 * 1024;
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
    /// Nobody reads the output, so there is nothing to wait for.
    unwatched: bool,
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
        if !state.unwatched {
            state.unacked += bytes;
            state.paused |= state.unacked >= HIGH_WATERMARK;
        }
        state.last_output = Some(Instant::now());
    }

    fn ack(&self, bytes: usize) {
        let mut state = self.state();
        state.unacked = state.unacked.saturating_sub(bytes);
        state.paused &= state.unacked > LOW_WATERMARK;
        self.changed.notify_all();
    }

    /// Starts counting from nothing, whoever was reading before.
    fn watch(&self, watched: bool) {
        let mut state = self.state();
        state.unwatched = !watched;
        state.unacked = 0;
        state.paused = false;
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

/// What wakes the thread that waits for a shell.
enum Wake {
    /// The session was dropped: end the shell.
    Close,
    OutputEnded,
}

struct ChildPoll(Duration);

impl Default for ChildPoll {
    fn default() -> Self {
        Self(CHILD_POLL)
    }
}

/// How long ending a session waits for its processes, and when it stops asking nicely.
const END_TIMEOUT: Duration = Duration::from_secs(5);
const END_GRACE: Duration = Duration::from_secs(1);

struct EndTiming {
    timeout: Duration,
    grace: Duration,
}

impl Default for EndTiming {
    fn default() -> Self {
        Self { timeout: END_TIMEOUT, grace: END_GRACE }
    }
}

/// One process, told apart from a later one with the same number by when it started.
#[derive(Clone, Debug, PartialEq)]
struct Process {
    pid: u32,
    parent: u32,
    tty: String,
    started: String,
}

/// What a session that is being ended has still to see die.
#[derive(Default)]
struct Ending {
    /// Disconnects once the shell has been waited for.
    reaped: Option<Receiver<()>>,
    left: Vec<Process>,
}

impl Ending {
    fn finish(&mut self, timing: &EndTiming) -> Result<(), String> {
        if let Some(reaped) = &self.reaped {
            if reaped.recv_timeout(timing.timeout) == Err(RecvTimeoutError::Timeout) {
                return Err("the terminal did not end".into());
            }
            self.reaped = None;
        }
        outlive(&mut self.left, timing)
    }
}

struct Session {
    generation: u64,
    pid: Option<u32>,
    /// Disconnects once the shell has been waited for.
    reaped: Option<Receiver<()>>,
    master: Box<dyn MasterPty + Send>,
    input: Sender<Vec<u8>>,
    supervisor: Sender<Wake>,
    flow: Arc<Flow>,
}

impl Drop for Session {
    fn drop(&mut self) {
        self.flow.close();
        // Fails once the shell has ended, when there is nothing to kill.
        let _ = self.supervisor.send(Wake::Close);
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
    child_poll: ChildPoll,
    end_timing: EndTiming,
    /// By session id, until everything of it is seen dead.
    ending: Mutex<HashMap<String, Arc<Mutex<Ending>>>>,
}

impl Sessions {
    pub fn foreground(&self) -> Vec<Foreground> {
        lock(&self.open)
            .iter()
            .filter_map(|(id, session)| {
                Some(Foreground {
                    session_id: id.clone(),
                    pid: foreground_pid(session.master.as_ref())?,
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

        let pid = child.process_id();
        let (reaping, reaped) = channel::<()>();
        let input = spawn_writer(writer);
        let flow = Arc::new(Flow::default());
        let sink: Arc<dyn PtySink> = Arc::new(sink);
        // Sent before the reader starts, so it precedes the shell's own output.
        if let Some(notice) = launch.notice {
            sink.output(notice.into_bytes());
        }
        let (supervisor, wakes) = channel();
        let drained = stream_output(
            reader,
            Arc::clone(&sink),
            Arc::clone(&flow),
            supervisor.clone(),
        );

        let generation = self.next_generation.fetch_add(1, Ordering::Relaxed);
        sessions.insert(
            id.to_string(),
            Session {
                generation,
                pid,
                reaped: Some(reaped),
                master: pty.master,
                input,
                supervisor,
                flow: Arc::clone(&flow),
            },
        );

        let registry = Arc::clone(&self.open);
        let id = id.to_string();
        supervise(child, wakes, self.child_poll.0, drained, flow, reaping, move || {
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

    pub fn write(&self, id: &str, data: impl AsRef<[u8]>) -> Result<(), String> {
        lock(&self.open)
            .get(id)
            .ok_or("unknown session")?
            .input
            .send(data.as_ref().to_vec())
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

    /// Whether someone is reading the output. A new session is watched; an
    /// unwatched one never pauses.
    pub fn watch(&self, id: &str, watched: bool) -> Result<(), String> {
        lock(&self.open)
            .get(id)
            .ok_or("unknown session")?
            .flow
            .watch(watched);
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

    /// Kills the session and returns once the shell, what it started and what
    /// holds its terminal have ended. One that is already over is not an error.
    /// After a failure, calling again waits for the same processes.
    pub fn end(&self, id: &str) -> Result<(), String> {
        let found = self.still_running(id)?;
        let ending = {
            let mut pending = self.ending.lock().unwrap_or_else(PoisonError::into_inner);
            let session = lock(&self.open).remove(id);
            // The shell may have ended by itself since the listing, which keeps its worth.
            if session.is_some() || !found.is_empty() {
                let entry = pending.entry(id.to_string()).or_default();
                let mut ending = entry.lock().unwrap_or_else(PoisonError::into_inner);
                if let Some(mut session) = session {
                    ending.reaped = session.reaped.take();
                }
                ending.left.extend(found);
            }
            pending.get(id).cloned()
        };
        let Some(ending) = ending else {
            return Ok(());
        };
        ending.lock().unwrap_or_else(PoisonError::into_inner).finish(&self.end_timing)?;
        self.ending.lock().unwrap_or_else(PoisonError::into_inner).remove(id);
        Ok(())
    }

    /// Listed while the session stays open: its children are handed over when the
    /// shell dies, and the name of its terminal cannot be taken by another.
    fn still_running(&self, id: &str) -> Result<Vec<Process>, String> {
        let (pid, tty) = match lock(&self.open).get(id) {
            Some(Session { pid: Some(pid), reaped: Some(reaped), master, .. }) if reaped.try_recv() != Err(TryRecvError::Disconnected) => {
                (*pid, terminal_name(master.as_ref()))
            }
            _ => return Ok(Vec::new()),
        };
        Ok(of_the_terminal(processes()?, pid, tty.as_deref(), std::process::id()))
    }

    pub fn kill(&self, id: &str) -> Result<(), String> {
        lock(&self.open)
            .remove(id)
            .map(drop)
            .ok_or_else(|| "unknown session".to_string())
    }
}

/// Every process, leaving out those that only wait to be reaped.
#[cfg(unix)]
fn processes() -> Result<Vec<Process>, String> {
    listed(std::process::Command::new("ps").args(["-A", "-o", "pid=,ppid=,stat=,tty=,lstart="]))
}

#[cfg(unix)]
fn listed(command: &mut std::process::Command) -> Result<Vec<Process>, String> {
    let said = command.output().map_err(|error| format!("cannot list processes: {error}"))?;
    if !said.status.success() {
        return Err(format!("cannot list processes: {}", said.status));
    }
    let alive = |line: &str| {
        let mut fields = line.split_whitespace();
        let (pid, parent) = (fields.next()?.parse().ok()?, fields.next()?.parse().ok()?);
        let (state, tty) = (fields.next()?, fields.next()?.to_string());
        (!state.starts_with('Z')).then_some(())?;
        Some(Process { pid, parent, tty, started: fields.collect::<Vec<_>>().join(" ") })
    };
    Ok(String::from_utf8_lossy(&said.stdout).lines().filter_map(alive).collect())
}

/// Windows has no `ps`; only the shell itself is waited for there.
#[cfg(windows)]
fn processes() -> Result<Vec<Process>, String> {
    Ok(Vec::new())
}

/// The shell, what descends from it and what holds its terminal, however it got
/// there; never `own`, the process that asks.
fn of_the_terminal(all: Vec<Process>, shell: u32, tty: Option<&str>, own: u32) -> Vec<Process> {
    // `ps` says `??` or `?` for a process that has no terminal.
    let tty = tty.filter(|name| !name.is_empty() && !name.starts_with('?'));
    let mut found: Vec<u32> = all
        .iter()
        .filter(|process| process.pid == shell || tty == Some(process.tty.as_str()))
        .map(|process| process.pid)
        .collect();
    let mut next = 0;
    while let Some(&parent) = found.get(next) {
        let children: Vec<u32> = all.iter().filter(|p| p.parent == parent && !found.contains(&p.pid)).map(|p| p.pid).collect();
        found.extend(children);
        next += 1;
    }
    all.into_iter().filter(|process| process.pid != own && found.contains(&process.pid)).collect()
}

/// Waits until none of them runs, killing those that are still there after a
/// while. What is left in `pids` after a failure still runs.
fn outlive(pids: &mut Vec<Process>, timing: &EndTiming) -> Result<(), String> {
    let started = Instant::now();
    let mut forced = false;
    while !pids.is_empty() {
        let running = processes()?;
        pids.retain(|process| running.iter().any(|found| found.pid == process.pid && found.started == process.started));
        if started.elapsed() > timing.timeout && !pids.is_empty() {
            return Err("some processes of the terminal are still running".into());
        }
        if !forced && started.elapsed() > timing.grace && !pids.is_empty() {
            forced = true;
            let targets = pids.iter().map(|process| process.pid.to_string());
            // Some may have ended since they were listed, which is what is wanted.
            let _ = std::process::Command::new("kill").arg("-KILL").args(targets).status();
        }
        thread::sleep(REAP_POLL);
    }
    Ok(())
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

/// Ids become part of event names, which Tauri restricts to these characters,
/// and of output frames, which give their length one byte.
pub fn is_valid_id(id: &str) -> bool {
    (1..=MAX_ID).contains(&id.len())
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
    #[cfg(unix)]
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

#[cfg(unix)]
fn foreground_pid(master: &dyn MasterPty) -> Option<i32> {
    master.process_group_leader()
}

/// Windows has no foreground process group to ask for.
#[cfg(windows)]
fn foreground_pid(_master: &dyn MasterPty) -> Option<i32> {
    None
}

/// The terminal as `ps` names it.
#[cfg(unix)]
fn terminal_name(master: &dyn MasterPty) -> Option<String> {
    let path = master.tty_name()?;
    let name = path.to_str()?;
    Some(name.strip_prefix("/dev/").unwrap_or(name).to_string())
}

#[cfg(windows)]
fn terminal_name(_master: &dyn MasterPty) -> Option<String> {
    None
}

/// A plain handle on the master side. portable-pty's own writer types Enter and
/// Ctrl-D into the terminal when dropped, which a running program would read.
#[cfg(unix)]
fn input_handle(master: &dyn MasterPty) -> Result<std::fs::File, String> {
    let raw = master
        .as_raw_fd()
        .ok_or("terminal has no file descriptor")?;
    // SAFETY: `master` owns `raw` and stays borrowed while it is duplicated.
    let borrowed = unsafe { std::os::fd::BorrowedFd::borrow_raw(raw) };
    borrowed
        .try_clone_to_owned()
        .map(std::fs::File::from)
        .map_err(|error| error.to_string())
}

#[cfg(windows)]
fn input_handle(master: &dyn MasterPty) -> Result<Box<dyn std::io::Write + Send>, String> {
    master.take_writer().map_err(|error| error.to_string())
}

fn spawn_writer(mut writer: impl Write + Send + 'static) -> Sender<Vec<u8>> {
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
    supervisor: Sender<Wake>,
) -> Receiver<()> {
    let (chunks, pending) = sync_channel::<Vec<u8>>(QUEUED_READS);
    thread::spawn(move || {
        let mut buffer = [0u8; READ_SIZE];
        while let Ok(count @ 1..) = reader.read(&mut buffer) {
            if chunks.send(buffer[..count].to_vec()).is_err() {
                break;
            }
        }
        // Nobody is waiting once the shell has been reaped.
        let _ = supervisor.send(Wake::OutputEnded);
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
    wakes: Receiver<Wake>,
    child_poll: Duration,
    drained: Receiver<()>,
    flow: Arc<Flow>,
    reaping: Sender<()>,
    on_exit: impl FnOnce() + Send + 'static,
) {
    thread::spawn(move || {
        let mut hurried = 0;
        loop {
            let pause = if hurried > 0 { REAP_POLL } else { child_poll };
            match wakes.recv_timeout(pause) {
                Ok(Wake::Close) | Err(RecvTimeoutError::Disconnected) => break,
                Ok(Wake::OutputEnded) => hurried = REAP_LOOKS,
                Err(RecvTimeoutError::Timeout) => hurried = hurried.saturating_sub(1),
            }
            if !matches!(child.try_wait(), Ok(None)) {
                break;
            }
        }
        if matches!(child.try_wait(), Ok(None)) {
            // Sends SIGHUP, then SIGKILL if the shell ignores it.
            let _ = child.kill();
        }
        let _ = child.wait();
        drop(reaping);
        flow.release();
        // Background jobs can keep the terminal open, so the drain is bounded.
        let _ = drained.recv_timeout(OUTPUT_DRAIN);
        flow.close();
        on_exit();
    });
}

// These drive a POSIX shell.
#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::sync::mpsc::{channel, Receiver, Sender};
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

    /// Whether the process still runs; one that is only waiting to be reaped does not.
    fn running(pid: u32) -> bool {
        let said = std::process::Command::new("ps").args(["-o", "stat=", "-p", &pid.to_string()]).output().expect("ps");
        let state = String::from_utf8_lossy(&said.stdout).trim().to_string();
        !state.is_empty() && !state.starts_with('Z')
    }

    #[test]
    fn ending_a_session_waits_for_what_it_started_even_if_that_ignores_hangup() {
        let sessions = Sessions::default();
        let (sink, events) = channel();
        let cwd = std::env::temp_dir().canonicalize().expect("temp");
        let launch = Launch { shell: "/bin/sh", cwd: &cwd, cols: 80, rows: 24, notice: None, env: Vec::new() };
        sessions.spawn("a", launch, sink).expect("spawn");
        sessions.write("a", "sh -c 'trap \"\" HUP TERM; echo pid=$$=; sleep 30'\n").expect("write");

        let started = Instant::now();
        let mut said = String::new();
        let pid = loop {
            assert!(started.elapsed() < TIMEOUT, "no pid in {said:?}");
            if let Ok(Event::Output(bytes)) = events.recv_timeout(TIMEOUT) {
                said.push_str(&String::from_utf8_lossy(&bytes));
            }
            let found = said.split("pid=").skip(1).find_map(|rest| rest.split_once('=').and_then(|(number, _)| number.parse::<u32>().ok()));
            if let Some(found) = found {
                break found;
            }
        };
        assert!(running(pid));

        sessions.end("a").expect("end");

        assert!(!running(pid));
        assert_eq!(sessions.write("a", "x"), Err("unknown session".into()));
        assert_eq!(sessions.end("a"), Ok(()));
    }

    /// Types `command`, which prints `pid=<number>=`, and returns the number.
    fn pid_said(sessions: &Sessions, id: &str, events: &Receiver<Event>, command: &str) -> u32 {
        sessions.write(id, format!("{command}\n")).expect("write");
        let started = Instant::now();
        let mut said = String::new();
        loop {
            assert!(started.elapsed() < TIMEOUT, "no pid in {said:?}");
            if let Ok(Event::Output(bytes)) = events.recv_timeout(TIMEOUT) {
                said.push_str(&String::from_utf8_lossy(&bytes));
            }
            let found = said.split("pid=").skip(1).find_map(|rest| rest.split_once('=').and_then(|(number, _)| number.parse::<u32>().ok()));
            if let Some(found) = found {
                return found;
            }
        }
    }

    fn force_kill(pid: u32) {
        std::process::Command::new("kill").args(["-KILL".to_string(), pid.to_string()]).status().expect("kill");
    }

    #[test]
    fn ending_a_session_reaches_a_job_its_parent_left_behind() {
        let sessions = Sessions::default();
        let events = start(&sessions, "a");
        let pid = pid_said(&sessions, "a", &events, "(nohup sleep 40 >/dev/null 2>&1 & echo pid=$!=)");
        assert!(running(pid));

        let ended = sessions.end("a");
        let survived = running(pid);
        if survived {
            force_kill(pid);
        }

        assert_eq!(ended, Ok(()));
        assert!(!survived);
    }

    #[test]
    fn a_failed_end_is_not_forgotten() {
        let sessions = Sessions {
            end_timing: EndTiming { timeout: Duration::from_millis(800), grace: Duration::from_secs(60) },
            ..Sessions::default()
        };
        let events = start(&sessions, "a");
        let pid = pid_said(&sessions, "a", &events, "sh -c 'trap \"\" HUP TERM; echo pid=$$=; exec sleep 30'");

        let first = sessions.end("a");
        let second = sessions.end("a");
        force_kill(pid);
        let third = sessions.end("a");

        assert!(first.is_err(), "{first:?}");
        assert!(second.is_err(), "{second:?}");
        assert_eq!(third, Ok(()));
    }

    #[test]
    fn a_listing_that_fails_is_not_taken_for_no_processes() {
        let failed = listed(&mut std::process::Command::new("false"));

        assert!(failed.is_err(), "{failed:?}");
    }

    #[test]
    fn what_belongs_to_a_terminal_is_found_by_descent_and_by_its_name() {
        let process = |pid, parent, tty: &str| Process { pid, parent, tty: tty.to_string(), started: "then".to_string() };
        let all = vec![
            process(10, 1, "ttys7"),
            process(11, 10, "??"),
            process(20, 1, "ttys7"),
            process(21, 20, "??"),
            process(30, 1, "??"),
            process(40, 1, "ttys8"),
            process(50, 1, "ttys7"),
        ];
        let pids = |tty: Option<&str>| of_the_terminal(all.clone(), 10, tty, 50).iter().map(|p| p.pid).collect::<Vec<_>>();

        assert_eq!(pids(Some("ttys7")), [10, 11, 20, 21]);
        for unusable in [None, Some(""), Some("??")] {
            assert_eq!(pids(unusable), [10, 11], "{unusable:?}");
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

    fn start(sessions: &Sessions, id: &str) -> Receiver<Event> {
        let (sink, events) = channel();
        let launch = Launch {
            shell: "/bin/sh",
            cwd: &std::env::temp_dir(),
            cols: 80,
            rows: 24,
            notice: None,
            env: Vec::new(),
        };
        sessions.spawn(id, launch, sink).expect("spawn");
        events
    }

    fn wait_for_exit(events: &Receiver<Event>) {
        let deadline = Instant::now() + TIMEOUT;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            match events.recv_timeout(left) {
                Ok(Event::Exit) => return,
                Ok(Event::Output(_)) => {}
                Err(error) => panic!("no exit event: {error}"),
            }
        }
    }

    /// Reads output without acknowledging it until none arrives for a while.
    fn read_until_quiet(events: &Receiver<Event>) -> usize {
        let deadline = Instant::now() + TIMEOUT;
        let mut total = 0;
        while Instant::now() < deadline && total < 4 * 1024 * 1024 {
            match events.recv_timeout(Duration::from_millis(500)) {
                Ok(Event::Output(bytes)) => total += bytes.len(),
                _ => return total,
            }
        }
        panic!("output never paused, got {total} bytes");
    }

    /// The sink is dropped once the emitting thread and the supervisor both end.
    fn wait_for_threads_to_end(events: &Receiver<Event>) {
        let deadline = Instant::now() + TIMEOUT;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            match events.recv_timeout(left) {
                Ok(_) => {}
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return,
                Err(error) => panic!("output thread still alive: {error}"),
            }
        }
    }

    /// The end has to be noticed by what the terminal says, not by looking.
    fn rarely_looking() -> Sessions {
        Sessions {
            child_poll: ChildPoll(Duration::from_secs(60)),
            ..Sessions::default()
        }
    }

    #[test]
    fn a_shell_that_ends_is_announced_without_waiting_to_look() {
        let sessions = rarely_looking();
        let events = start(&sessions, "a");

        sessions.write("a", "exit\n").expect("write");

        wait_for_exit(&events);
        assert_eq!(sessions.write("a", "x"), Err("unknown session".into()));
    }

    #[test]
    fn a_shell_that_only_closes_its_terminal_stays_until_killed() {
        let sessions = Sessions::default();
        let events = start(&sessions, "a");

        sessions
            .write(
                "a",
                "exec sh -c 'exec >/dev/null 2>&1 </dev/null; exec sleep 30'\n",
            )
            .expect("write");

        let deadline = Instant::now() + Duration::from_millis(1500);
        while let Ok(event) =
            events.recv_timeout(deadline.saturating_duration_since(Instant::now()))
        {
            assert!(
                matches!(event, Event::Output(_)),
                "the shell was taken for ended"
            );
        }
        sessions.kill("a").expect("still there");
        wait_for_exit(&events);
    }

    #[test]
    fn a_shell_that_leaves_a_job_behind_is_still_announced() {
        let sessions = Sessions::default();
        let events = start(&sessions, "a");

        sessions
            .write("a", "trap '' HUP; sleep 8 & exit\n")
            .expect("write");

        wait_for_exit(&events);
    }

    /// Some systems never close the output while a job holds the terminal.
    #[test]
    fn an_end_the_output_does_not_tell_is_found_by_looking() {
        let child = std::process::Command::new("true").spawn().expect("spawn");
        let (_supervisor, wakes) = channel();
        let (_, drained) = channel::<()>();
        let (ended, end) = channel();

        supervise(
            Box::new(child),
            wakes,
            Duration::from_millis(10),
            drained,
            Arc::default(),
            channel().0,
            move || {
                let _ = ended.send(());
            },
        );

        assert_eq!(end.recv_timeout(TIMEOUT), Ok(()));
    }

    #[test]
    fn a_kill_does_not_wait_to_look() {
        let sessions = rarely_looking();
        let events = start(&sessions, "a");

        sessions.kill("a").expect("kill");

        wait_for_exit(&events);
    }

    #[test]
    fn output_pauses_while_unacknowledged() {
        let sessions = Sessions::default();
        let events = start(&sessions, "a");
        sessions.write("a", "yes\n").expect("write");
        let total = read_until_quiet(&events);
        assert!(total >= HIGH_WATERMARK, "paused too early at {total} bytes");
        assert!(total <= HIGH_WATERMARK + MAX_BATCH + READ_SIZE, "{total}");

        sessions.ack("a", total).expect("ack");
        let resumed = events.recv_timeout(TIMEOUT);
        assert!(
            matches!(resumed, Ok(Event::Output(_))),
            "no output after ack"
        );
    }

    #[test]
    fn kill_wakes_a_paused_session() {
        let sessions = Sessions::default();
        let events = start(&sessions, "a");
        sessions.write("a", "yes\n").expect("write");
        read_until_quiet(&events);
        sessions.kill("a").expect("kill");
        wait_for_exit(&events);
        wait_for_threads_to_end(&events);
    }

    /// A shell cannot finish exiting while its output is unread (macOS holds the
    /// session leader), so cleanup follows once the frontend catches up.
    #[test]
    fn shell_ending_while_paused_is_cleaned_up_after_acks() {
        for ending in ["kill %1; exit", "kill -9 $$"] {
            let sessions = Sessions::default();
            let events = start(&sessions, "a");
            sessions
                .write("a", &format!("yes & sleep 2; {ending}\n"))
                .expect("write");
            let mut pending = read_until_quiet(&events);
            assert!(pending >= HIGH_WATERMARK, "{ending}: not paused");

            loop {
                // Fails once the session is gone, which is what this waits for.
                let _ = sessions.ack("a", pending);
                match events.recv_timeout(TIMEOUT) {
                    Ok(Event::Output(bytes)) => pending = bytes.len(),
                    Ok(Event::Exit) => break,
                    Err(error) => panic!("{ending}: no exit event: {error}"),
                }
            }
            assert_eq!(sessions.write("a", "x"), Err("unknown session".into()));
            wait_for_threads_to_end(&events);
        }
    }
}

#[cfg(all(test, windows))]
mod windows_tests {
    use super::*;
    use std::sync::mpsc::Sender;

    impl PtySink for Sender<Option<Vec<u8>>> {
        fn output(&self, bytes: Vec<u8>) {
            let _ = self.send(Some(bytes));
        }
        fn exit(&self) {
            let _ = self.send(None);
        }
    }

    #[test]
    fn a_session_runs_the_default_shell_until_it_exits() {
        let sessions = Sessions::default();
        let (sink, events) = channel();
        let launch = Launch {
            shell: &resolve_shell(None),
            cwd: &std::env::temp_dir(),
            cols: 80,
            rows: 24,
            notice: None,
            env: vec![("PULSO_ADDED", Some("here".into()))],
        };
        sessions.spawn("a", launch, sink).expect("spawn");
        // The console asks where the cursor is and waits for the terminal to say.
        sessions.write("a", "\x1b[1;1R").expect("answer");
        sessions
            .write("a", "echo [%PULSO_ADDED%]\r\nexit\r\n")
            .expect("write");

        let deadline = Instant::now() + Duration::from_secs(20);
        let mut seen = String::new();
        loop {
            match events.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
                Ok(Some(bytes)) => seen.push_str(&String::from_utf8_lossy(&bytes)),
                Ok(None) => break,
                Err(error) => panic!("no exit: {error}, saw {seen:?}"),
            }
        }
        assert!(seen.contains("[here]"), "saw {seen:?}");
    }
}
