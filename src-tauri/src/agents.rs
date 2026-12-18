use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::pty::{Foreground, PtyManager};

const AGENTS: [&str; 8] = [
    "claude",
    "codex",
    "gemini",
    "opencode",
    "cursor-agent",
    "droid",
    "aider",
    "amp",
];
/// Programs whose first argument is what actually runs.
const INTERPRETERS: [&str; 6] = ["node", "bun", "python", "sh", "bash", "zsh"];
/// An agent that printed something this recently is taken to be working.
const QUIET_AFTER: Duration = Duration::from_secs(2);
/// A working Claude keeps redrawing; this much silence means it was interrupted.
const STALLED_AFTER: Duration = Duration::from_secs(5);
const POLL: Duration = Duration::from_secs(1);

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AgentState {
    Working,
    Idle,
    /// Waiting for the user's permission or answer.
    Blocked,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Agent {
    pub session_id: String,
    pub agent: &'static str,
    pub state: AgentState,
}

fn known(path: &str) -> Option<&'static str> {
    let name = Path::new(path).file_name()?.to_str()?;
    let stem = [".js", ".mjs", ".cjs", ".py"]
        .iter()
        .find_map(|extension| name.strip_suffix(extension))
        .unwrap_or(name);
    AGENTS.iter().find(|agent| **agent == stem).copied()
}

/// Names the agent a command line runs, if any.
pub fn identify(command: &str) -> Option<&'static str> {
    let mut words = command.split_whitespace();
    let program = words.next()?;
    if let Some(agent) = known(program) {
        return Some(agent);
    }
    let interpreter = Path::new(program).file_name()?.to_str()?.to_ascii_lowercase();
    // macOS names it `Python`, and versioned binaries end in something like `3.12`.
    let family = interpreter.trim_end_matches(|c: char| c.is_ascii_digit() || c == '.');
    if !INTERPRETERS.contains(&family) {
        return None;
    }
    known(words.next()?)
}

fn activity_state(quiet: Option<Duration>) -> AgentState {
    match quiet {
        Some(quiet) if quiet < QUIET_AFTER => AgentState::Working,
        _ => AgentState::Idle,
    }
}

/// What the agent's own hooks last wrote, if anything.
fn reported_state(file: &Path) -> Option<AgentState> {
    match fs::read_to_string(file).ok()?.trim() {
        "working" => Some(AgentState::Working),
        "idle" => Some(AgentState::Idle),
        "blocked" => Some(AgentState::Blocked),
        _ => None,
    }
}

fn effective_state(reported: Option<AgentState>, quiet: Option<Duration>) -> AgentState {
    match reported {
        Some(AgentState::Working) if quiet.is_some_and(|quiet| quiet > STALLED_AFTER) => {
            AgentState::Idle
        }
        Some(state) => state,
        None => activity_state(quiet),
    }
}

/// No hook says a prompt was answered, so the keys that answer one do.
pub fn answered(file: &Path, input: &str) {
    let answers = input.contains('\r')
        || input == "\u{1b}"
        || (input.len() == 1 && input.as_bytes()[0].is_ascii_digit());
    if answers && reported_state(file) == Some(AgentState::Blocked) {
        // A failed write only leaves the mark on until the next hook.
        let _ = fs::write(file, "working");
    }
}

fn parse_processes(listing: &str) -> HashMap<i32, String> {
    listing
        .lines()
        .filter_map(|line| {
            let (pid, command) = line.trim().split_once(' ')?;
            Some((pid.parse().ok()?, command.trim().to_string()))
        })
        .collect()
}

/// `None` when the process list could not be read, which says nothing about the agents.
fn command_lines(ps: &str, pids: &[i32]) -> Option<HashMap<i32, String>> {
    if pids.is_empty() {
        return Some(HashMap::new());
    }
    let list: Vec<String> = pids.iter().map(i32::to_string).collect();
    let output = Command::new(ps)
        .args(["-o", "pid=,command=", "-p", &list.join(",")])
        .output()
        .ok()?;
    let listing = String::from_utf8_lossy(&output.stdout);
    (output.status.success() || !listing.is_empty()).then(|| parse_processes(&listing))
}

/// Also forgets the reports of agents that are gone, so the next one starts clean.
fn collect(
    sessions: Vec<Foreground>,
    commands: &HashMap<i32, String>,
    report_file: impl Fn(&str) -> Option<PathBuf>,
) -> Vec<Agent> {
    let mut agents: Vec<Agent> = sessions
        .into_iter()
        .filter_map(|session| {
            let file = report_file(&session.session_id);
            let Some(agent) = commands.get(&session.pid).and_then(|line| identify(line)) else {
                if let Some(file) = file {
                    // Usually there is no report to remove.
                    let _ = fs::remove_file(file);
                }
                return None;
            };
            // Only Claude Code has hooks that report.
            let reported = file
                .filter(|_| agent == "claude")
                .and_then(|file| reported_state(&file));
            Some(Agent {
                agent,
                state: effective_state(reported, session.quiet),
                session_id: session.session_id,
            })
        })
        .collect();
    agents.sort_by(|a, b| a.session_id.cmp(&b.session_id));
    agents
}

/// The agents in the foreground of the open terminals.
fn scan(manager: &PtyManager) -> Option<Vec<Agent>> {
    let sessions = manager.foreground();
    let pids: Vec<i32> = sessions.iter().map(|session| session.pid).collect();
    let commands = command_lines("ps", &pids)?;
    Some(collect(sessions, &commands, |id| manager.agent_file(id)))
}

fn changed(last: &mut Vec<Agent>, next: Vec<Agent>) -> bool {
    if *last == next {
        return false;
    }
    *last = next;
    true
}

/// Publishes `agents-changed` whenever the list differs from the previous one.
pub fn watch(app: AppHandle) {
    thread::spawn(move || {
        let mut last = Vec::new();
        loop {
            thread::sleep(POLL);
            let Some(next) = scan(&app.state::<PtyManager>()) else {
                continue;
            };
            if changed(&mut last, next) {
                // Emitting only fails while the app is shutting down.
                let _ = app.emit("agents-changed", &last);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pty::PtySink;
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::time::Instant;

    struct Silent;

    impl PtySink for Silent {
        fn output(&self, _bytes: Vec<u8>) {}
        fn exit(&self) {}
    }

    #[test]
    fn agents_are_recognised_by_program_or_script() {
        for (command, expected) in [
            ("claude", Some("claude")),
            ("/Users/me/.local/bin/claude --resume", Some("claude")),
            ("node /usr/local/bin/codex", Some("codex")),
            ("node /opt/gemini/gemini.js -p hi", Some("gemini")),
            ("/bin/sh /tmp/x/claude", Some("claude")),
            ("/opt/homebrew/Frameworks/Python.framework/Versions/3.14/Resources/Python.app/Contents/MacOS/Python /opt/homebrew/bin/aider", Some("aider")),
            ("/usr/bin/python3.12 /usr/local/bin/aider", Some("aider")),
            ("vim claude", None),
            ("-zsh", None),
            ("/bin/sh -l", None),
            ("", None),
        ] {
            assert_eq!(identify(command), expected, "{command:?}");
        }
    }

    #[test]
    fn output_in_the_last_two_seconds_means_working() {
        let state = |millis| activity_state(Some(Duration::from_millis(millis)));
        assert_eq!(state(500), AgentState::Working);
        assert_eq!(state(2_500), AgentState::Idle);
        assert_eq!(activity_state(None), AgentState::Idle);
    }

    #[test]
    fn a_list_is_published_only_when_it_changes() {
        let agent = |state| Agent {
            session_id: "a".into(),
            agent: "claude",
            state,
        };
        let mut last = Vec::new();
        assert!(!changed(&mut last, Vec::new()));
        assert!(changed(&mut last, vec![agent(AgentState::Idle)]));
        assert!(!changed(&mut last, vec![agent(AgentState::Idle)]));
        assert!(changed(&mut last, vec![agent(AgentState::Working)]));
        assert!(changed(&mut last, Vec::new()));
    }

    #[test]
    fn a_ps_that_cannot_run_reports_nothing_known() {
        assert_eq!(command_lines("pulso-no-such-ps", &[1]), None);
        assert_eq!(command_lines("pulso-no-such-ps", &[]), Some(HashMap::new()));
    }

    /// A scan is empty-handed when the leader it asks about has just exited, so it is retried.
    fn wait_until(manager: &PtyManager, wanted: impl Fn(&[Agent]) -> bool) {
        let deadline = Instant::now() + Duration::from_secs(8);
        loop {
            let found = scan(manager);
            if found.as_deref().is_some_and(&wanted) {
                return;
            }
            assert!(Instant::now() < deadline, "last scan: {found:?}");
            thread::sleep(Duration::from_millis(50));
        }
    }

    fn wait_for(manager: &PtyManager, names: &[&str]) {
        wait_until(manager, |found| {
            found.iter().map(|entry| entry.agent).eq(names.iter().copied())
        });
    }

    #[test]
    fn a_running_agent_is_listed_until_it_ends() {
        let dir = std::env::temp_dir().join(format!("pulso-agent-{}", std::process::id()));
        fs::create_dir_all(&dir).expect("dir");
        let script = dir.join("claude");
        fs::write(&script, "#!/bin/sh\nsleep 2\n").expect("script");
        fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).expect("chmod");
        let manager = PtyManager::with_shell("/bin/sh");
        manager
            .spawn("a", &dir, 80, 24, None, Silent)
            .expect("spawn");
        wait_for(&manager, &[]);

        manager
            .write("a", &format!("{}\n", script.display()))
            .expect("write");

        wait_for(&manager, &["claude"]);
        wait_for(&manager, &[]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn what_claude_reports_wins_over_output_activity() {
        use AgentState::{Blocked, Idle, Working};
        for (reported, quiet_secs, expected) in [
            (Some(Blocked), 60, Blocked),
            (Some(Working), 1, Working),
            (Some(Working), 6, Idle),
            (Some(Idle), 0, Idle),
            (None, 0, Working),
            (None, 60, Idle),
        ] {
            let quiet = Some(Duration::from_secs(quiet_secs));
            assert_eq!(effective_state(reported, quiet), expected, "{reported:?} {quiet_secs}");
        }
    }

    #[test]
    fn answering_a_prompt_ends_the_blocked_state() {
        let file = std::env::temp_dir().join(format!("pulso-answer-{}", std::process::id()));
        for (before, input, after) in [
            ("blocked", "\r", "working"),
            ("blocked", "2", "working"),
            ("blocked", "\u{1b}", "working"),
            ("blocked", "\u{1b}[A", "blocked"),
            ("blocked", "a", "blocked"),
            ("idle", "\r", "idle"),
        ] {
            fs::write(&file, before).expect("write");
            answered(&file, input);
            assert_eq!(fs::read_to_string(&file).expect("read"), after, "{before} {input:?}");
        }
        let _ = fs::remove_file(&file);
    }

    #[test]
    fn a_claude_session_that_reports_blocked_is_listed_as_blocked() {
        let dir = std::env::temp_dir().join(format!("pulso-blocked-{}", std::process::id()));
        fs::create_dir_all(&dir).expect("dir");
        let script = dir.join("claude");
        let body = "#!/bin/sh\nprintf blocked > \"$PULSO_AGENT_FILE\"\nsleep 3\n";
        fs::write(&script, body).expect("script");
        fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).expect("chmod");
        let manager = PtyManager::with_shell("/bin/sh");
        manager.report_agents_to(dir.join("state"));
        manager
            .spawn("a", &dir, 80, 24, None, Silent)
            .expect("spawn");
        manager
            .write("a", &format!("{}\n", script.display()))
            .expect("write");

        wait_until(&manager, |found| {
            found.first().map(|entry| entry.state) == Some(AgentState::Blocked)
        });
        let file = manager.agent_file("a").expect("file");
        wait_for(&manager, &[]);
        assert!(!file.exists(), "a finished agent must not leave its state behind");

        manager.write("a", "exit\n").expect("exit");
        let _ = fs::remove_dir_all(&dir);
    }
}
