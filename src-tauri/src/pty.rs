use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use pulso_daemon::{is_valid_id, resolve_shell, Launch, Sessions};
pub use pulso_daemon::{Foreground, PtySink};
use tauri::{AppHandle, Emitter, State};

use crate::{agents, config, hooks};

pub struct PtyManager {
    shell: String,
    sessions: Sessions,
    /// Where each session's agent hooks report, one file per session.
    agent_dir: OnceLock<PathBuf>,
}

/// Removes the session's agent report before telling that it ended.
struct Reporting<S> {
    sink: S,
    agent_file: Option<PathBuf>,
}

impl<S: PtySink> PtySink for Reporting<S> {
    fn output(&self, bytes: Vec<u8>) {
        self.sink.output(bytes);
    }

    fn exit(&self) {
        if let Some(file) = &self.agent_file {
            // Usually there is no report to remove.
            let _ = std::fs::remove_file(file);
        }
        self.sink.exit();
    }
}

impl PtyManager {
    pub fn with_shell(shell: impl Into<String>) -> Self {
        Self {
            shell: shell.into(),
            sessions: Sessions::default(),
            agent_dir: OnceLock::new(),
        }
    }

    pub fn foreground(&self) -> Vec<Foreground> {
        self.sessions.foreground()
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
        let (shell, notice) = self.choose_shell(preferred_shell);
        let agent_file = self.agent_file(id);
        let launch = Launch {
            shell,
            cwd,
            cols,
            rows,
            notice,
            // Never inherit the file of a terminal that Pulso itself was started from.
            env: vec![(
                hooks::MARKER,
                agent_file.clone().map(PathBuf::into_os_string),
            )],
        };
        self.sessions
            .spawn(id, launch, Reporting { sink, agent_file })
    }

    pub fn write(&self, id: &str, data: &str) -> Result<(), String> {
        self.sessions.write(id, data)
    }

    /// Reports output the frontend has finished processing.
    pub fn ack(&self, id: &str, bytes: usize) -> Result<(), String> {
        self.sessions.ack(id, bytes)
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        self.sessions.resize(id, cols, rows)
    }

    pub fn kill(&self, id: &str) -> Result<(), String> {
        self.sessions.kill(id)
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
    use pulso_daemon::{HIGH_WATERMARK, MAX_BATCH, READ_SIZE};
    use std::sync::mpsc::{Receiver, Sender};
    use std::time::{Duration, Instant};

    const TIMEOUT: Duration = Duration::from_secs(5);

    enum Event {
        Output(Vec<u8>),
        Exit,
    }

    struct Events(Sender<Event>);

    impl PtySink for Events {
        fn output(&self, bytes: Vec<u8>) {
            let _ = self.0.send(Event::Output(bytes));
        }
        fn exit(&self) {
            let _ = self.0.send(Event::Exit);
        }
    }

    fn channel() -> (Events, Receiver<Event>) {
        let (sender, receiver) = std::sync::mpsc::channel();
        (Events(sender), receiver)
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
        assert!(
            matches!(resumed, Ok(Event::Output(_))),
            "no output after ack"
        );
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
