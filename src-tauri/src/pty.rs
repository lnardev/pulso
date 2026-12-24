use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, MutexGuard, OnceLock, PoisonError};

use pulso_daemon::{
    is_valid_id, resolve_shell, Launch, Link, RemoteSession, RemoteSink, Sessions, Timing,
};
pub use pulso_daemon::{Foreground, PtySink};
use serde::Serialize;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, State};

use crate::remote::{self, Place, Remotes};
use crate::{agents, config, hooks};

pub struct PtyManager {
    shell: String,
    sessions: Sessions,
    remotes: Mutex<Remotes>,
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
            remotes: Mutex::default(),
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

    fn remotes(&self) -> MutexGuard<'_, Remotes> {
        self.remotes.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Opens a session through `dial`, or takes up one left there; the other
    /// calls then work on it by id.
    pub fn spawn_remote(
        &self,
        id: &str,
        dial: impl Fn() -> Command + Send + 'static,
        cols: u16,
        rows: u16,
        resume: bool,
        sink: impl RemoteSink,
    ) -> Result<(), String> {
        if !is_valid_id(id) {
            return Err("invalid session id".into());
        }
        let mut remotes = self.remotes();
        // Asked for again by a reloaded window: the old handle is let go.
        remotes.detach(id);
        let open = if resume {
            RemoteSession::resume
        } else {
            RemoteSession::open
        };
        remotes.insert(id, open(dial, id, cols, rows, Timing::default(), sink));
        Ok(())
    }

    /// Lets go of a remote session without ending it.
    pub fn detach(&self, id: &str) -> Result<(), String> {
        if self.remotes().detach(id) {
            Ok(())
        } else {
            Err("unknown session".into())
        }
    }

    /// For when the app closes.
    pub fn detach_remotes(&self) {
        self.remotes().detach_all();
    }

    pub fn write(&self, id: &str, data: &str) -> Result<(), String> {
        match self.remotes().get(id) {
            Some(remote) => remote.write(data),
            None => self.sessions.write(id, data),
        }
    }

    /// Reports output the frontend has finished processing.
    pub fn ack(&self, id: &str, bytes: usize) -> Result<(), String> {
        match self.remotes().get(id) {
            Some(remote) => {
                remote.ack(bytes);
                Ok(())
            }
            None => self.sessions.ack(id, bytes),
        }
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        match self.remotes().get(id) {
            Some(remote) => {
                remote.resize(cols, rows);
                Ok(())
            }
            None => self.sessions.resize(id, cols, rows),
        }
    }

    pub fn kill(&self, id: &str) -> Result<(), String> {
        if self.remotes().kill(id) {
            return Ok(());
        }
        self.sessions.kill(id)
    }
}

impl Default for PtyManager {
    fn default() -> Self {
        Self::with_shell(resolve_shell(std::env::var("SHELL").ok().as_deref()))
    }
}

/// First byte of a binary message: what the terminal bytes after it are.
const OUTPUT_FRAME: u8 = 0;
const HISTORY_FRAME: u8 = 1;

#[derive(Serialize)]
#[serde(tag = "event", rename_all = "camelCase")]
enum Notice {
    Exit,
    Link { link: Link },
}

/// Sends a session to the view that opened it, over one channel to keep the order.
struct ChannelSink(Channel<InvokeResponseBody>);

impl ChannelSink {
    // Sending only fails while the app is shutting down.
    fn frame(&self, kind: u8, mut bytes: Vec<u8>) {
        bytes.insert(0, kind);
        let _ = self.0.send(InvokeResponseBody::Raw(bytes));
    }

    fn notice(&self, notice: Notice) {
        if let Ok(json) = serde_json::to_string(&notice) {
            let _ = self.0.send(InvokeResponseBody::Json(json));
        }
    }
}

impl PtySink for ChannelSink {
    fn output(&self, bytes: Vec<u8>) {
        self.frame(OUTPUT_FRAME, bytes);
    }

    fn exit(&self) {
        self.notice(Notice::Exit);
    }
}

impl RemoteSink for ChannelSink {
    fn history(&self, bytes: Vec<u8>) {
        self.frame(HISTORY_FRAME, bytes);
    }

    fn link(&self, link: Link) {
        self.notice(Notice::Link { link });
    }
}

#[expect(clippy::too_many_arguments, reason = "each one is a field the interface sends")]
#[tauri::command]
pub fn pty_spawn(
    app: AppHandle,
    manager: State<'_, PtyManager>,
    session_id: String,
    cwd: String,
    cols: u16,
    rows: u16,
    machine: Option<Place>,
    on_event: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    // On another machine the shell starts in the home directory there.
    if let Some(Place { target, resume }) = machine {
        let dial = remote::ssh(target)?;
        return manager.spawn_remote(&session_id, dial, cols, rows, resume, ChannelSink(on_event));
    }
    // An unreadable configuration must not stop terminals from opening.
    let preferred = config::path(&app)
        .and_then(|path| config::load(&path))
        .ok()
        .and_then(|config| config.shell);
    manager.spawn(
        &session_id,
        Path::new(&cwd),
        cols,
        rows,
        preferred.as_deref(),
        ChannelSink(on_event),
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
pub fn pty_detach(manager: State<'_, PtyManager>, session_id: String) -> Result<(), String> {
    manager.detach(&session_id)
}

#[tauri::command]
pub fn pty_kill(manager: State<'_, PtyManager>, session_id: String) -> Result<(), String> {
    manager.kill(&session_id)
}

// These rely on Unix programs and permissions.
#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::process::Stdio;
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

    impl RemoteSink for Events {
        fn history(&self, _: Vec<u8>) {}
        fn link(&self, _: Link) {}
    }

    /// A transport that notes its pid and never answers.
    fn silent(note: &Path) -> impl Fn() -> Command + Send + 'static {
        let note = note.to_path_buf();
        move || {
            let mut command = Command::new("/bin/sh");
            command
                .args(["-c", "echo $$ > \"$0\"; exec sleep 30"])
                .arg(&note);
            command
        }
    }

    fn pid_in(note: &Path) -> String {
        let deadline = Instant::now() + TIMEOUT;
        loop {
            let said = std::fs::read_to_string(note).unwrap_or_default();
            if said.ends_with('\n') {
                return said.trim().to_string();
            }
            assert!(Instant::now() < deadline, "the transport never started");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    fn is_running(pid: &str) -> bool {
        let status = Command::new("/bin/kill")
            .args(["-0", pid])
            .stderr(Stdio::null())
            .status();
        status.expect("kill -0").success()
    }

    #[test]
    fn a_view_gets_bytes_as_they_are_and_notices_as_json_in_order() {
        let (sender, sent) = std::sync::mpsc::channel();
        let sink = ChannelSink(Channel::new(move |body| {
            let _ = sender.send(body);
            Ok(())
        }));

        sink.history(b"ls".to_vec());
        sink.output(vec![226, 148]);
        sink.link(Link::Reconnecting("lost".into()));
        sink.exit();

        let got: Vec<Vec<u8>> = sent
            .try_iter()
            .map(|body| match body {
                InvokeResponseBody::Raw(bytes) => bytes,
                InvokeResponseBody::Json(json) => json.into_bytes(),
            })
            .collect();
        assert_eq!(
            got,
            [
                b"\x01ls".to_vec(),
                vec![0, 226, 148],
                br#"{"event":"link","link":{"state":"reconnecting","reason":"lost"}}"#.to_vec(),
                br#"{"event":"exit"}"#.to_vec(),
            ]
        );
    }

    #[test]
    fn a_remote_session_takes_the_same_calls_as_a_local_one() {
        let note = std::env::temp_dir().join(format!("pulso-remote-{}", std::process::id()));
        let manager = manager();
        let open = |id: &str| manager.spawn_remote(id, silent(&note), 80, 24, false, channel().0);
        open("r").expect("spawn");

        assert_eq!(open("r"), Ok(()), "a reloaded window asks again");
        assert_eq!(open("a b"), Err("invalid session id".into()));
        assert_eq!(manager.write("r", "x"), Err("not connected".into()));
        assert_eq!(manager.ack("r", 1), Ok(()));
        assert_eq!(manager.resize("r", 100, 30), Ok(()));
        assert_eq!(manager.kill("r"), Ok(()));
        assert_eq!(manager.write("r", "x"), Err("unknown session".into()));
        manager.detach_remotes();
        let _ = std::fs::remove_file(&note);
    }

    #[test]
    fn closing_the_app_leaves_no_transport_behind() {
        let temp = std::env::temp_dir();
        let open_note = temp.join(format!("pulso-open-{}", std::process::id()));
        let closed_note = temp.join(format!("pulso-closed-{}", std::process::id()));
        let manager = manager();
        for (id, note) in [("open", &open_note), ("closed", &closed_note)] {
            manager
                .spawn_remote(id, silent(note), 80, 24, false, channel().0)
                .expect("spawn");
        }
        let pids = [pid_in(&open_note), pid_in(&closed_note)];
        // Still on its way to being killed when the app quits.
        manager.kill("closed").expect("kill");

        manager.detach_remotes();

        for pid in &pids {
            assert!(!is_running(pid), "{pid} is still running");
        }
        let _ = std::fs::remove_file(&open_note);
        let _ = std::fs::remove_file(&closed_note);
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
