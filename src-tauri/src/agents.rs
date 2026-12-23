use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::{Duration, Instant, SystemTime};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::pty::{Foreground, PtyManager};

const AGENTS: [&str; 9] = [
    "claude",
    "codex",
    "gemini",
    "opencode",
    "cursor-agent",
    "droid",
    "aider",
    "amp",
    "command-code",
];
/// Programs whose first argument that is not an option is what actually runs.
const INTERPRETERS: [&str; 6] = ["node", "bun", "python", "sh", "bash", "zsh"];
/// An agent that printed something this recently is taken to be working.
const QUIET_AFTER: Duration = Duration::from_secs(2);
/// A working Claude keeps redrawing; this much silence means it was interrupted.
const STALLED_AFTER: Duration = Duration::from_secs(5);
const POLL: Duration = Duration::from_secs(1);
/// How often the processes are listed while no terminal is printing.
const IDLE_POLL: Duration = Duration::from_secs(3);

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
    let interpreter = Path::new(program)
        .file_name()?
        .to_str()?
        .to_ascii_lowercase();
    // macOS names it `Python`, and versioned binaries end in something like `3.12`.
    let family = interpreter.trim_end_matches(|c: char| c.is_ascii_digit() || c == '.');
    if !INTERPRETERS.contains(&family) {
        return None;
    }
    // `python -m <module>` runs the module; other options are skipped.
    let script = words.find(|word| *word == "-m" || !word.starts_with('-'))?;
    known(if script == "-m" {
        words.next()?
    } else {
        script
    })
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

/// Command lines by process group, oldest process first.
fn parse_processes(listing: &str) -> HashMap<i32, Vec<String>> {
    let mut processes: Vec<(i32, i32, &str)> = listing
        .lines()
        .filter_map(|line| {
            let (pid, rest) = line.trim().split_once(' ')?;
            let (group, command) = rest.trim_start().split_once(' ')?;
            Some((pid.parse().ok()?, group.parse().ok()?, command.trim()))
        })
        .collect();
    processes.sort_unstable_by_key(|(pid, ..)| *pid);
    let mut groups: HashMap<i32, Vec<String>> = HashMap::new();
    for (_, group, command) in processes {
        groups.entry(group).or_default().push(command.to_string());
    }
    groups
}

/// `None` when the process list could not be read, which says nothing about the agents.
/// Every process is listed, because a group outlives the leader it is named after.
fn command_lines(ps: &str, groups: &[i32]) -> Option<HashMap<i32, Vec<String>>> {
    if groups.is_empty() {
        return Some(HashMap::new());
    }
    let output = Command::new(ps)
        .args(["-ax", "-o", "pid=,pgid=,command="])
        .output()
        .ok()?;
    let listing = String::from_utf8_lossy(&output.stdout);
    output.status.success().then(|| parse_processes(&listing))
}

/// When each of the report files that exist was last written.
fn reports_as_they_are(files: impl IntoIterator<Item = PathBuf>) -> HashMap<PathBuf, SystemTime> {
    files
        .into_iter()
        .filter_map(|file| Some((fs::metadata(&file).ok()?.modified().ok()?, file)))
        .map(|(written, file)| (file, written))
        .collect()
}

/// Also forgets the reports of agents that are gone, so the next one starts clean.
/// One written since `before` belongs to an agent the process list missed.
fn collect(
    sessions: Vec<Foreground>,
    commands: &HashMap<i32, Vec<String>>,
    report_file: impl Fn(&str) -> Option<PathBuf>,
    before: &HashMap<PathBuf, SystemTime>,
) -> Vec<Agent> {
    let mut agents: Vec<Agent> = sessions
        .into_iter()
        .filter_map(|session| {
            let file = report_file(&session.session_id);
            let in_front = commands.get(&session.pid);
            let Some(agent) = in_front.and_then(|lines| lines.iter().find_map(|l| identify(l)))
            else {
                if let Some(file) = file.filter(|file| is_unchanged(file, before)) {
                    // It may have gone with its session meanwhile.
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

fn is_unchanged(file: &Path, before: &HashMap<PathBuf, SystemTime>) -> bool {
    let written = fs::metadata(file).and_then(|metadata| metadata.modified()).ok();
    written.is_some() && written.as_ref() == before.get(file)
}

/// The agents in the foreground of the open terminals.
fn scan(manager: &PtyManager) -> Option<Vec<Agent>> {
    // Read before the processes: an agent may start while they are being listed.
    let open = manager.foreground();
    let before = reports_as_they_are(open.iter().filter_map(|session| manager.agent_file(&session.session_id)));
    let sessions = manager.foreground();
    let pids: Vec<i32> = sessions.iter().map(|session| session.pid).collect();
    let commands = command_lines("ps", &pids)?;
    Some(collect(sessions, &commands, |id| manager.agent_file(id), &before))
}

fn changed(last: &mut Vec<Agent>, next: Vec<Agent>) -> bool {
    if *last == next {
        return false;
    }
    *last = next;
    true
}

/// Whether to list the processes again, `since` the last time. A terminal that
/// printed lately is looked at until its agent has had time to be seen stalled.
fn is_due(since: Duration, mut quiet: impl Iterator<Item = Option<Duration>>) -> bool {
    since >= IDLE_POLL || quiet.any(|quiet| quiet.is_some_and(|quiet| quiet <= STALLED_AFTER + POLL))
}

/// Publishes `agents-changed` whenever the list differs from the previous one.
pub fn watch(app: AppHandle) {
    thread::spawn(move || {
        let mut last = Vec::new();
        let mut scanned = Instant::now();
        loop {
            thread::sleep(POLL);
            let manager = app.state::<PtyManager>();
            if !is_due(scanned.elapsed(), manager.foreground().iter().map(|session| session.quiet)) {
                continue;
            }
            scanned = Instant::now();
            let Some(next) = scan(&manager) else {
                continue;
            };
            if changed(&mut last, next) {
                // Emitting only fails while the app is shutting down.
                let _ = app.emit("agents-changed", &last);
            }
        }
    });
}

// These rely on Unix programs and permissions.
#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::pty::PtySink;
    use std::fs;
    use std::os::unix::fs::PermissionsExt;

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
            ("node --no-warnings /opt/gemini/gemini.js", Some("gemini")),
            ("python3 -u -m aider --yes", Some("aider")),
            ("python -m", None),
            ("node --inspect", None),
            ("/bin/sh -c vim claude", None),
            // The name Command Code gives its own process.
            ("command-code", Some("command-code")),
            ("node /usr/local/bin/command-code --add-dir ../web", Some("command-code")),
            ("vim claude", None),
            ("-zsh", None),
            ("/bin/sh -l", None),
            ("", None),
        ] {
            assert_eq!(identify(command), expected, "{command:?}");
        }
    }

    #[test]
    fn quiet_terminals_are_looked_at_less_often() {
        let secs = Duration::from_secs;
        assert!(is_due(secs(1), [Some(secs(0)), None].into_iter()));
        assert!(is_due(secs(1), [Some(secs(6))].into_iter()));
        assert!(!is_due(secs(1), [Some(secs(60)), None].into_iter()));
        assert!(is_due(secs(3), [Some(secs(60))].into_iter()));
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

    /// Retries, since a single `ps` may fail.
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
            found
                .iter()
                .map(|entry| entry.agent)
                .eq(names.iter().copied())
        });
    }

    /// An executable named `claude` in its own folder.
    fn fake_claude(label: &str, body: &str) -> (PathBuf, PathBuf) {
        let dir = std::env::temp_dir().join(format!("pulso-{label}-{}", std::process::id()));
        fs::create_dir_all(&dir).expect("dir");
        let script = dir.join("claude");
        fs::write(&script, format!("#!/bin/sh\n{body}\n")).expect("script");
        fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).expect("chmod");
        (dir, script)
    }

    #[test]
    fn processes_are_grouped_with_the_oldest_first() {
        let listing = "  12  10 /bin/claude --resume\n    9   10 tee log\n  30  30 -zsh\ngarbage\n";
        let groups = parse_processes(listing);
        assert_eq!(groups[&10], ["tee log", "/bin/claude --resume"]);
        assert_eq!(groups[&30], ["-zsh"]);
        assert_eq!(groups.len(), 2);
    }

    #[test]
    fn a_group_is_named_by_its_oldest_agent() {
        let session = Foreground {
            session_id: "a".into(),
            pid: 10,
            quiet: None,
        };
        let groups = parse_processes("12 10 codex\n11 10 claude\n9 10 tee log\n");
        let found = collect(vec![session], &groups, |_| None, &HashMap::new());
        assert_eq!(found.first().map(|entry| entry.agent), Some("claude"));
    }

    #[test]
    fn an_agent_anywhere_in_a_pipeline_is_listed() {
        let (dir, script) = fake_claude("pipeline", "sleep 2");
        let manager = PtyManager::with_shell("/bin/sh");
        manager
            .spawn("a", &dir, 80, 24, None, Silent)
            .expect("spawn");
        for pipeline in [
            format!("true | {}", script.display()),
            format!("{} | cat", script.display()),
        ] {
            manager.write("a", &format!("{pipeline}\n")).expect("write");
            wait_for(&manager, &["claude"]);
            wait_for(&manager, &[]);
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_running_agent_is_listed_until_it_ends() {
        let (dir, script) = fake_claude("agent", "sleep 2");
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
            assert_eq!(
                effective_state(reported, quiet),
                expected,
                "{reported:?} {quiet_secs}"
            );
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
            assert_eq!(
                fs::read_to_string(&file).expect("read"),
                after,
                "{before} {input:?}"
            );
        }
        let _ = fs::remove_file(&file);
    }

    #[test]
    fn only_a_report_that_was_there_before_the_scan_is_forgotten() {
        let dir = std::env::temp_dir().join(format!("pulso-reports-{}", std::process::id()));
        fs::create_dir_all(&dir).expect("folder");
        let [old, new] = ["old", "new"].map(|name| dir.join(name));
        let report = |id: &str| Some(dir.join(id));
        let session = |id: &str| Foreground { session_id: id.into(), pid: 1, quiet: None };
        fs::write(&old, "idle").expect("report");
        let before = reports_as_they_are([old.clone(), new.clone()]);
        // Written by an agent that started after the processes were listed.
        fs::write(&new, "blocked").expect("report");

        let found = collect(vec![session("old"), session("new")], &HashMap::new(), report, &before);

        assert_eq!(found, []);
        assert_eq!([old.exists(), new.exists()], [false, true]);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_claude_session_that_reports_blocked_is_listed_as_blocked() {
        let body = "printf blocked > \"$PULSO_AGENT_FILE\"\nsleep 3";
        let (dir, script) = fake_claude("blocked", body);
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
        assert!(
            !file.exists(),
            "a finished agent must not leave its state behind"
        );

        manager.write("a", "exit\n").expect("exit");
        let _ = fs::remove_dir_all(&dir);
    }
}
