use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Write};
use std::os::fd::BorrowedFd;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, sync_channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use tauri::{AppHandle, Emitter, State};

use crate::{agents, config, hooks};

const FALLBACK_SHELL: &str = "/bin/sh";
const CHILD_POLL: Duration = Duration::from_millis(50);
const OUTPUT_DRAIN: Duration = Duration::from_millis(500);
const READ_SIZE: usize = 8 * 1024;
const QUEUED_READS: usize = 64;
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

type Sessions = Arc<Mutex<HashMap<String, Session>>>;

pub struct PtyManager {
    shell: String,
    sessions: Sessions,
    next_generation: AtomicU64,
    /// Where each session's agent hooks report, one file per session.
    agent_dir: OnceLock<PathBuf>,
}

/// What is running in front of one terminal.
pub struct Foreground {
    pub session_id: String,
    /// Leader of the terminal's foreground process group.
    pub pid: i32,
    /// Time since the last output; `None` before any.
    pub quiet: Option<Duration>,
}

pub fn resolve_shell(configured: Option<&str>) -> String {
    configured
        .filter(|path| Path::new(path).is_file())
        .unwrap_or(FALLBACK_SHELL)
        .to_string()
}

fn lock(sessions: &Sessions) -> MutexGuard<'_, HashMap<String, Session>> {
    sessions.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Ids become part of event names, which Tauri restricts to these characters.
fn is_valid_id(id: &str) -> bool {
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

fn shell_command(shell: &str, cwd: &Path, agent_file: Option<&Path>) -> CommandBuilder {
    let mut command = CommandBuilder::new(shell);
    // Login shell: apps launched from the desktop do not inherit the user's PATH.
    command.arg("-l");
    command.cwd(cwd);
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    // Never inherit the file of a terminal that Pulso itself was started from.
    match agent_file {
        Some(file) => command.env(hooks::MARKER, file),
        None => command.env_remove(hooks::MARKER),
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

impl PtyManager {
    pub fn with_shell(shell: impl Into<String>) -> Self {
        Self {
            shell: shell.into(),
            sessions: Sessions::default(),
            next_generation: AtomicU64::new(0),
            agent_dir: OnceLock::new(),
        }
    }

    pub fn foreground(&self) -> Vec<Foreground> {
        lock(&self.sessions)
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

    pub fn report_agents_to(&self, dir: PathBuf) {
        // Without the directory hooks write nothing and activity is used instead.
        if std::fs::create_dir_all(&dir).is_ok() {
            let _ = self.agent_dir.set(dir);
        }
    }

    pub fn agent_file(&self, id: &str) -> Option<PathBuf> {
        let dir = self.agent_dir.get()?;
        is_valid_id(id).then(|| dir.join(id))
    }

    pub fn default_shell(&self) -> &str {
        &self.shell
    }

    /// The preferred shell when it exists, else the default and what to tell the user.
    fn choose_shell<'a>(&'a self, preferred: Option<&'a str>) -> (&'a str, Option<String>) {
        match preferred.filter(|path| !path.is_empty()) {
            None => (&self.shell, None),
            Some(path) if Path::new(path).is_file() => (path, None),
            Some(path) => {
                let notice = format!("Pulso: {path} not found, using {}\r\n", self.shell);
                (&self.shell, Some(notice))
            }
        }
    }

    pub fn spawn(
        &self,
        id: &str,
        cwd: &Path,
        cols: u16,
        rows: u16,
        preferred_shell: Option<&str>,
        sink: impl PtySink,
    ) -> Result<(), String> {
        if !is_valid_id(id) {
            return Err("invalid session id".into());
        }
        if !cwd.is_dir() {
            return Err(format!("directory does not exist: {}", cwd.display()));
        }

        let mut sessions = lock(&self.sessions);
        if sessions.contains_key(id) {
            return Err("session already exists".into());
        }

        let pty = native_pty_system()
            .openpty(size(cols, rows))
            .map_err(|error| error.to_string())?;
        let reader = pty
            .master
            .try_clone_reader()
            .map_err(|error| error.to_string())?;
        let writer = input_handle(pty.master.as_ref())?;
        let (shell, notice) = self.choose_shell(preferred_shell);
        let agent_file = self.agent_file(id);
        let child = pty
            .slave
            .spawn_command(shell_command(shell, cwd, agent_file.as_deref()))
            .map_err(|error| error.to_string())?;

        let input = spawn_writer(writer);
        let flow = Arc::new(Flow::default());
        let sink: Arc<dyn PtySink> = Arc::new(sink);
        // Sent before the reader starts, so it precedes the shell's own output.
        if let Some(notice) = notice {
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

        let registry = Arc::clone(&self.sessions);
        let id = id.to_string();
        supervise(child, alive_signal, drained, flow, move || {
            let mut sessions = lock(&registry);
            if sessions.get(&id).is_some_and(|s| s.generation == generation) {
                sessions.remove(&id);
            }
            drop(sessions);
            if let Some(file) = agent_file {
                // Usually there is no report to remove.
                let _ = std::fs::remove_file(file);
            }
            sink.exit();
        });
        Ok(())
    }

    pub fn write(&self, id: &str, data: &str) -> Result<(), String> {
        lock(&self.sessions)
            .get(id)
            .ok_or("unknown session")?
            .input
            .send(data.as_bytes().to_vec())
            .map_err(|_| "session is closed".to_string())
    }

    /// Reports output the frontend has finished processing.
    pub fn ack(&self, id: &str, bytes: usize) -> Result<(), String> {
        lock(&self.sessions)
            .get(id)
            .ok_or("unknown session")?
            .flow
            .ack(bytes);
        Ok(())
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        lock(&self.sessions)
            .get(id)
            .ok_or("unknown session")?
            .master
            .resize(size(cols, rows))
            .map_err(|error| error.to_string())
    }

    pub fn kill(&self, id: &str) -> Result<(), String> {
        lock(&self.sessions)
            .remove(id)
            .map(drop)
            .ok_or_else(|| "unknown session".to_string())
    }
}

impl Default for PtyManager {
    fn default() -> Self {
        Self::with_shell(resolve_shell(std::env::var("SHELL").ok().as_deref()))
    }
}

struct EventSink {
    app: AppHandle,
    id: String,
}

impl PtySink for EventSink {
    fn output(&self, bytes: Vec<u8>) {
        // Emitting only fails while the app is shutting down.
        let _ = self.app.emit(&format!("pty-output:{}", self.id), bytes);
    }

    fn exit(&self) {
        let _ = self.app.emit(&format!("pty-exit:{}", self.id), ());
    }
}

#[tauri::command]
pub fn pty_spawn(
    app: AppHandle,
    manager: State<'_, PtyManager>,
    session_id: String,
    cwd: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    // An unreadable configuration must not stop terminals from opening.
    let preferred = config::path(&app)
        .and_then(|path| config::load(&path))
        .ok()
        .and_then(|config| config.shell);
    let sink = EventSink {
        app,
        id: session_id.clone(),
    };
    manager.spawn(
        &session_id,
        Path::new(&cwd),
        cols,
        rows,
        preferred.as_deref(),
        sink,
    )
}

#[tauri::command]
pub fn pty_write(
    manager: State<'_, PtyManager>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    manager.write(&session_id, &data)?;
    if let Some(file) = manager.agent_file(&session_id) {
        agents::answered(&file, &data);
    }
    Ok(())
}

#[tauri::command]
pub fn pty_ack(
    manager: State<'_, PtyManager>,
    session_id: String,
    bytes: usize,
) -> Result<(), String> {
    manager.ack(&session_id, bytes)
}

#[tauri::command]
pub fn pty_resize(
    manager: State<'_, PtyManager>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    manager.resize(&session_id, cols, rows)
}

#[tauri::command]
pub fn pty_kill(manager: State<'_, PtyManager>, session_id: String) -> Result<(), String> {
    manager.kill(&session_id)
}

#[cfg(test)]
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

    fn start(manager: &PtyManager, id: &str) -> Receiver<Event> {
        let (sink, events) = channel();
        manager
            .spawn(id, &std::env::temp_dir(), 80, 24, None, sink)
            .expect("spawn");
        events
    }

    fn read_until(events: &Receiver<Event>, needle: &str) -> String {
        let deadline = Instant::now() + TIMEOUT;
        let mut seen = String::new();
        while !seen.contains(needle) {
            let left = deadline.saturating_duration_since(Instant::now());
            match events.recv_timeout(left) {
                Ok(Event::Output(bytes)) => seen.push_str(&String::from_utf8_lossy(&bytes)),
                _ => panic!("never saw {needle:?} in {seen:?}"),
            }
        }
        seen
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

    fn manager() -> PtyManager {
        PtyManager::with_shell("/bin/sh")
    }

    #[test]
    fn resolve_shell_falls_back_to_sh() {
        assert_eq!(resolve_shell(Some("/bin/cat")), "/bin/cat");
        assert_eq!(resolve_shell(None), "/bin/sh");
        assert_eq!(resolve_shell(Some("")), "/bin/sh");
        assert_eq!(resolve_shell(Some("/nope/shell")), "/bin/sh");
    }

    #[test]
    fn spawn_streams_output() {
        let manager = manager();
        let events = start(&manager, "a");
        manager.write("a", "echo pulso_$((1))ok\n").expect("write");
        read_until(&events, "pulso_1ok");
    }

    #[test]
    fn resize_changes_the_terminal_size() {
        let manager = manager();
        let events = start(&manager, "a");
        manager.resize("a", 101, 37).expect("resize");
        manager.write("a", "stty size\n").expect("write");
        read_until(&events, "37 101");
    }

    #[test]
    fn kill_removes_session_and_emits_exit() {
        let manager = manager();
        let events = start(&manager, "a");
        manager.kill("a").expect("kill");
        assert_eq!(manager.write("a", "x"), Err("unknown session".into()));
        wait_for_exit(&events);
    }

    #[test]
    fn kill_ends_a_shell_that_ignores_hangup() {
        let manager = manager();
        let events = start(&manager, "a");
        manager
            .write("a", "trap '' HUP; echo trap_$((1))set; sleep 30\n")
            .expect("write");
        read_until(&events, "trap_1set");
        manager.kill("a").expect("kill");
        wait_for_exit(&events);
    }

    #[test]
    fn sessions_are_isolated() {
        let manager = manager();
        let first = start(&manager, "a");
        let second = start(&manager, "b");
        manager.write("a", "echo first_$((1))\n").expect("write");
        manager.write("b", "echo second_$((2))\n").expect("write");
        assert!(!read_until(&first, "first_1").contains("second_"));
        assert!(!read_until(&second, "second_2").contains("first_"));
    }

    #[test]
    fn spawn_rejects_missing_cwd() {
        let manager = manager();
        let (sink, _events) = channel();
        let error = manager
            .spawn("a", Path::new("/nope/dir"), 80, 24, None, sink)
            .unwrap_err();
        assert!(error.contains("/nope/dir"), "{error}");
        assert_eq!(manager.write("a", "x"), Err("unknown session".into()));
    }

    #[test]
    fn spawn_rejects_duplicate_id_and_keeps_the_first() {
        let manager = manager();
        let events = start(&manager, "a");
        let (sink, _other) = channel();
        let duplicate = manager.spawn("a", &std::env::temp_dir(), 80, 24, None, sink);
        assert_eq!(duplicate, Err("session already exists".into()));
        manager.write("a", "echo still_$((1))\n").expect("write");
        read_until(&events, "still_1");
    }

    #[test]
    fn spawn_rejects_ids_unusable_in_event_names() {
        let manager = manager();
        for id in ["", "a b", "a.b"] {
            let (sink, _events) = channel();
            let result = manager.spawn(id, &std::env::temp_dir(), 80, 24, None, sink);
            assert_eq!(result, Err("invalid session id".into()), "{id:?}");
        }
    }

    #[test]
    fn ops_on_unknown_session_fail() {
        let manager = manager();
        let unknown = Err("unknown session".to_string());
        assert_eq!(manager.write("ghost", "x"), unknown);
        assert_eq!(manager.resize("ghost", 80, 24), unknown);
        assert_eq!(manager.kill("ghost"), unknown);
        assert_eq!(manager.ack("ghost", 1), unknown);
    }

    #[test]
    fn shell_exit_cleans_up() {
        let manager = manager();
        let events = start(&manager, "a");
        manager.write("a", "exit\n").expect("write");
        wait_for_exit(&events);
        assert_eq!(manager.write("a", "x"), Err("unknown session".into()));
    }

    #[test]
    fn kill_sends_no_input_to_the_running_program() {
        let received = std::env::temp_dir().join(format!("pulso-kill-{}", std::process::id()));
        let manager = manager();
        let events = start(&manager, "a");
        let command = format!(
            "trap '' HUP; stty raw -echo; echo ready_$((1)); dd bs=1 count=1 of='{}'\n",
            received.display()
        );
        manager.write("a", &command).expect("write");
        read_until(&events, "ready_1");
        std::thread::sleep(Duration::from_millis(100));

        manager.kill("a").expect("kill");
        wait_for_exit(&events);

        let bytes = std::fs::read(&received).unwrap_or_default();
        let _ = std::fs::remove_file(&received);
        assert_eq!(bytes, b"", "the program received input on kill");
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

    #[test]
    fn output_pauses_while_unacknowledged() {
        let manager = manager();
        let events = start(&manager, "a");
        manager.write("a", "yes\n").expect("write");
        let total = read_until_quiet(&events);
        assert!(total >= HIGH_WATERMARK, "paused too early at {total} bytes");
        assert!(total <= HIGH_WATERMARK + MAX_BATCH + READ_SIZE, "{total}");

        manager.ack("a", total).expect("ack");
        let resumed = events.recv_timeout(TIMEOUT);
        assert!(matches!(resumed, Ok(Event::Output(_))), "no output after ack");
    }

    #[test]
    fn kill_wakes_a_paused_session() {
        let manager = manager();
        let events = start(&manager, "a");
        manager.write("a", "yes\n").expect("write");
        read_until_quiet(&events);
        manager.kill("a").expect("kill");
        wait_for_exit(&events);
        wait_for_threads_to_end(&events);
    }

    /// A shell cannot finish exiting while its output is unread (macOS holds the
    /// session leader), so cleanup follows once the frontend catches up.
    #[test]
    fn shell_ending_while_paused_is_cleaned_up_after_acks() {
        for ending in ["kill %1; exit", "kill -9 $$"] {
            let manager = manager();
            let events = start(&manager, "a");
            manager
                .write("a", &format!("yes & sleep 2; {ending}\n"))
                .expect("write");
            let mut pending = read_until_quiet(&events);
            assert!(pending >= HIGH_WATERMARK, "{ending}: not paused");

            loop {
                // Fails once the session is gone, which is what this waits for.
                let _ = manager.ack("a", pending);
                match events.recv_timeout(TIMEOUT) {
                    Ok(Event::Output(bytes)) => pending = bytes.len(),
                    Ok(Event::Exit) => break,
                    Err(error) => panic!("{ending}: no exit event: {error}"),
                }
            }
            assert_eq!(manager.write("a", "x"), Err("unknown session".into()));
            wait_for_threads_to_end(&events);
        }
    }

    fn start_with_shell(manager: &PtyManager, shell: &str) -> Receiver<Event> {
        let (sink, events) = channel();
        manager
            .spawn("a", &std::env::temp_dir(), 80, 24, Some(shell), sink)
            .expect("spawn");
        events
    }

    #[test]
    fn a_preferred_shell_replaces_the_default() {
        use std::os::unix::fs::PermissionsExt;
        let script = std::env::temp_dir().join(format!("pulso-shell-{}", std::process::id()));
        std::fs::write(&script, "#!/bin/sh\necho preferred_$((1))\nsleep 5\n").expect("write");
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).expect("chmod");
        let manager = manager();
        let events = start_with_shell(&manager, script.to_str().expect("utf-8"));
        read_until(&events, "preferred_1");
        let _ = std::fs::remove_file(&script);
    }

    #[test]
    fn a_missing_preferred_shell_is_reported_and_replaced() {
        let manager = manager();
        let events = start_with_shell(&manager, "/nope/fish");
        read_until(&events, "/nope/fish not found, using /bin/sh");
        manager.write("a", "echo still_$((1))\n").expect("write");
        read_until(&events, "still_1");
    }
}
