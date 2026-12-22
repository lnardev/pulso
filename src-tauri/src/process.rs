//! Runs commands that must end by themselves, within a time limit, and stops
//! them when the app closes.
use std::collections::HashMap;
use std::io::{self, PipeReader, Read, Write};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::{mpsc, Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use crate::tree::Tree;

/// How long to wait for what a finished command said.
const LAST_WORDS: Duration = Duration::from_secs(2);
/// Only the end of a very long output is kept.
const KEPT_OUTPUT: usize = 64 * 1024;
/// The longest answer `Running::read` accepts.
const MOST_DATA: usize = 8 * 1024 * 1024;

/// A windowed app on Windows would open a console for every program it starts.
pub fn hide_window(command: &mut Command) {
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::os::windows::process::CommandExt::creation_flags(command, CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = command;
}

/// How long a command is given to end once asked.
const GRACE: Duration = Duration::from_secs(2);

/// Stops the command and whatever it started.
fn stop_tree(child: &mut Child, tree: &Tree) {
    tree.ask();
    let asked = Instant::now();
    while matches!(child.try_wait(), Ok(None)) && asked.elapsed() < GRACE {
        thread::sleep(Duration::from_millis(50));
    }
    tree.end();
    // In case there was no tree to end.
    let _ = child.kill();
    let _ = child.wait();
}

/// Reads while the command runs, so a chatty one never blocks on a full pipe.
fn listen(mut pipe: PipeReader) -> mpsc::Receiver<Vec<u8>> {
    let (sender, receiver) = mpsc::channel();
    thread::spawn(move || {
        let mut chunk = [0; 4096];
        while let Ok(read @ 1..) = pipe.read(&mut chunk) {
            if sender.send(chunk[..read].to_vec()).is_err() {
                break;
            }
        }
    });
    receiver
}

/// The last `kept` bytes of what arrived, and whether there was more, without
/// waiting long for a helper that keeps the pipe open.
fn collect(chunks: &mpsc::Receiver<Vec<u8>>, kept: usize, deadline: Instant) -> (Vec<u8>, bool) {
    let mut said = Vec::new();
    let mut cut = false;
    while let Ok(chunk) = chunks.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        said.extend(chunk);
        let excess = said.len().saturating_sub(kept);
        said.drain(..excess);
        cut |= excess > 0;
    }
    (said, cut)
}

/// The end of an output, as words for a person.
fn words(said: &[u8]) -> String {
    let start = said.len().saturating_sub(KEPT_OUTPUT);
    String::from_utf8_lossy(&said[start..]).trim().to_string()
}

/// An error, told with `reason`, unless the command succeeded.
fn verdict(program: &str, status: Option<ExitStatus>, reason: String, timeout: Duration) -> Result<(), String> {
    match status {
        Some(status) if status.success() => Ok(()),
        Some(status) if reason.is_empty() => Err(format!("{program} failed: {status}")),
        Some(_) => Err(reason),
        None => Err(format!("timed out after {} s\n{reason}", timeout.as_secs()).trim_end().to_string()),
    }
}

/// `None` when the time ran out and the command had to be stopped.
fn wait_for(child: &mut Child, tree: &Tree, timeout: Duration) -> io::Result<Option<ExitStatus>> {
    let started = Instant::now();
    loop {
        if let Some(status) = child.try_wait()? {
            return Ok(Some(status));
        }
        if started.elapsed() >= timeout {
            stop_tree(child, tree);
            return Ok(None);
        }
        thread::sleep(Duration::from_millis(50));
    }
}

/// What is wanted of what a command prints.
#[derive(Clone, Copy, PartialEq)]
enum Output {
    /// The end of all of it, notices included.
    Log,
    /// All of its standard output, with the notices apart.
    Data,
}

impl Output {
    fn kept(self) -> usize {
        match self {
            Self::Log => KEPT_OUTPUT,
            Self::Data => MOST_DATA,
        }
    }
}

/// Starts the command in its own process group, with one pipe for all it
/// prints, or for `Output::Data` a second one for its notices.
fn start(mut command: Command, input: Option<Vec<u8>>, output: Output) -> io::Result<(Child, PipeReader, Option<PipeReader>)> {
    let (reader, writer) = io::pipe()?;
    let (notices, noting) = if output == Output::Data {
        let (notices, noting) = io::pipe()?;
        (Some(notices), noting)
    } else {
        (None, writer.try_clone()?)
    };
    command
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(writer)
        .stderr(noting);
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    hide_window(&mut command);
    let mut child = command.spawn()?;
    if let (Some(mut stdin), Some(input)) = (child.stdin.take(), input) {
        // On its own thread: the command may print before it has read it all.
        thread::spawn(move || stdin.write_all(&input));
    }
    Ok((child, reader, notices))
}

/// How a command ended and what it left to read.
struct Ended {
    program: String,
    /// `None` when it was stopped for taking too long.
    status: Option<ExitStatus>,
    said: Vec<u8>,
    /// Whether `said` is only the end of what was printed.
    cut: bool,
    /// Empty unless the notices were asked for apart.
    noted: Vec<u8>,
}

/// The commands under way, so closing the app can stop them.
#[derive(Debug, Default, Clone)]
pub struct Running(Arc<Mutex<HashMap<u32, Arc<Tree>>>>);

impl Running {
    fn trees(&self) -> MutexGuard<'_, HashMap<u32, Arc<Tree>>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    #[cfg(test)]
    pub fn is_empty(&self) -> bool {
        self.trees().is_empty()
    }

    pub fn stop_all(&self) {
        // Asked, not killed, so git can clean up after itself.
        for tree in self.trees().values() {
            tree.ask();
        }
        #[cfg(windows)]
        self.end_after_grace();
    }

    /// Windows cannot ask, so commands get a moment to finish before being ended.
    #[cfg(windows)]
    fn end_after_grace(&self) {
        let closing = Instant::now();
        while !self.trees().is_empty() && closing.elapsed() < GRACE {
            thread::sleep(Duration::from_millis(50));
        }
        for tree in self.trees().values() {
            tree.end();
        }
    }

    /// Runs until the command ends or `timeout` passes, giving it `input`. What
    /// it printed comes back, as the error when it fails.
    pub fn run(&self, command: Command, input: Option<Vec<u8>>, timeout: Duration) -> Result<String, String> {
        let ended = self.execute(command, input, timeout, Output::Log)?;
        let said = words(&ended.said);
        verdict(&ended.program, ended.status, said.clone(), timeout)?;
        Ok(said)
    }

    /// Like `run`, for a command that answers with data: all of its standard
    /// output comes back, without the notices, which tell why when it fails.
    pub fn read(&self, command: Command, timeout: Duration) -> Result<String, String> {
        let ended = self.execute(command, None, timeout, Output::Data)?;
        let noted = words(&ended.noted);
        let reason = if noted.is_empty() { words(&ended.said) } else { noted };
        verdict(&ended.program, ended.status, reason, timeout)?;
        if ended.cut {
            return Err(format!("{} answered with more than {} MiB", ended.program, MOST_DATA / (1024 * 1024)));
        }
        Ok(String::from_utf8_lossy(&ended.said).trim().to_string())
    }

    fn execute(&self, command: Command, input: Option<Vec<u8>>, timeout: Duration, output: Output) -> Result<Ended, String> {
        let program = command.get_program().to_string_lossy().into_owned();
        let (mut child, reader, notices) =
            start(command, input, output).map_err(|error| format!("cannot run {program}: {error}"))?;
        let chunks = listen(reader);
        let notes = notices.map(listen);
        let tree = Arc::new(Tree::of(&child));
        self.trees().insert(child.id(), Arc::clone(&tree));
        let ended = wait_for(&mut child, &tree, timeout);
        self.trees().remove(&child.id());
        let status = ended.map_err(|error| error.to_string())?;
        if status.is_some_and(|status| !status.success()) {
            // A helper left behind would hold the pipe open, and outlive the command.
            tree.end();
        }
        let deadline = Instant::now() + LAST_WORDS;
        let (said, cut) = collect(&chunks, output.kept(), deadline);
        let noted = notes.map_or_else(Vec::new, |notes| collect(&notes, KEPT_OUTPUT, deadline).0);
        Ok(Ended { program, status, said, cut, noted })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::thread;
    use std::time::Instant;

    fn shell(script: &str) -> Command {
        let mut command = Command::new("sh");
        command.args(["-c", script]);
        command
    }

    const PLENTY: Duration = Duration::from_secs(30);

    #[test]
    fn what_a_command_prints_comes_back_in_order() {
        let command = shell("echo one; echo two >&2; echo three");

        let said = Running::default().run(command, None, PLENTY);

        assert_eq!(said, Ok("one\ntwo\nthree".to_string()));
    }

    #[test]
    fn the_input_reaches_the_command_unchanged() {
        let message = "first line\n\n# not a comment\n$(touch nothing)";

        let said = Running::default().run(shell("cat"), Some(message.into()), PLENTY);

        assert_eq!(said, Ok(message.to_string()));
    }

    #[test]
    fn only_the_end_of_a_very_long_output_is_kept() {
        let command = shell("yes line | head -n 100000; echo last");

        let said = Running::default().run(command, None, PLENTY).expect("runs");

        assert!(said.len() <= KEPT_OUTPUT, "{}", said.len());
        assert!(said.ends_with("line\nlast"));
    }

    #[test]
    fn data_comes_back_whole_and_without_the_notices() {
        let command = shell("echo notice >&2; yes line | head -n 100000; echo last");

        let said = Running::default().read(command, PLENTY).expect("runs");

        assert_eq!(said.len(), "line\n".len() * 100_000 + "last".len());
        assert!(said.starts_with("line\n"));
    }

    #[test]
    fn data_that_fails_is_explained_by_the_notices() {
        let error = Running::default().read(shell("echo half; echo boom >&2; exit 1"), PLENTY);

        assert_eq!(error, Err("boom".to_string()));
    }

    #[test]
    fn data_past_the_limit_is_refused_instead_of_cut() {
        let command = shell(&format!("head -c {} /dev/zero", MOST_DATA + 1));

        let error = Running::default().read(command, PLENTY).expect_err("too long");

        assert_eq!(error, "sh answered with more than 8 MiB");
    }

    #[test]
    fn a_silent_failure_is_still_an_error_with_words() {
        let error = Running::default().run(shell("exit 3"), None, PLENTY).expect_err("failed");

        assert!(error.contains("exit status: 3"), "{error}");
    }

    #[test]
    fn a_command_that_does_not_end_is_stopped() {
        // The child outlives the shell unless the whole group is stopped.
        let command = shell("echo started; sleep 30; true");
        let started = Instant::now();

        let error = Running::default().run(command, None, Duration::from_millis(200)).expect_err("stopped");

        assert!(error.contains("timed out"), "{error}");
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn a_failed_command_does_not_wait_for_what_it_left_behind() {
        let command = shell("echo boom >&2; sleep 20 & exit 1");
        let started = Instant::now();

        let error = Running::default().run(command, None, PLENTY).expect_err("failed");

        assert_eq!(error, "boom");
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn a_helper_that_keeps_the_output_open_does_not_hold_up_a_success() {
        let command = shell("echo done; sleep 20 &");
        let started = Instant::now();

        let said = Running::default().run(command, None, PLENTY);

        assert_eq!(said, Ok("done".to_string()));
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn running_commands_are_stopped_when_the_app_closes() {
        let running = Running::default();
        let shared = running.clone();
        let worker = thread::spawn(move || shared.run(shell("sleep 30; true"), None, Duration::from_secs(60)));
        let started = Instant::now();
        while running.is_empty() && started.elapsed() < Duration::from_secs(5) {
            thread::sleep(Duration::from_millis(10));
        }

        running.stop_all();

        assert!(worker.join().expect("worker").is_err());
        assert!(started.elapsed() < Duration::from_secs(10));
        assert!(running.is_empty());
    }
}

#[cfg(all(test, windows))]
mod windows_tests {
    use super::*;
    use std::path::PathBuf;

    const PLENTY: Duration = Duration::from_secs(30);

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pulso-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("folder");
        dir
    }

    fn script(dir: &std::path::Path, name: &str, lines: &str) -> Command {
        let path = dir.join(name);
        std::fs::write(&path, format!("@echo off\r\n{lines}\r\n")).expect("script");
        let mut command = Command::new("cmd");
        command.arg("/c").arg(path);
        command
    }

    #[test]
    fn windows_a_failed_command_ends_what_it_left_behind() {
        let dir = folder("left");
        // The helper would write its file a few seconds after its parent failed.
        script(&dir, "helper.cmd", "ping -n 4 127.0.0.1 >nul\r\necho late> \"%~dp0late.txt\"");
        let parent = script(&dir, "parent.cmd", "start /b cmd /c \"%~dp0helper.cmd\"\r\necho boom\r\nexit /b 1");

        let error = Running::default().run(parent, None, PLENTY).expect_err("failed");
        thread::sleep(Duration::from_secs(6));

        assert!(error.contains("boom"), "{error}");
        assert!(!dir.join("late.txt").exists(), "the helper outlived the command");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn windows_closing_lets_a_short_command_finish() {
        let dir = folder("closing");
        let command = script(&dir, "short.cmd", "ping -n 2 127.0.0.1 >nul\r\necho done");
        let running = Running::default();
        let other = running.clone();
        let under_way = thread::spawn(move || other.run(command, None, PLENTY));
        while running.is_empty() {
            thread::sleep(Duration::from_millis(10));
        }

        running.stop_all();

        assert_eq!(under_way.join().expect("thread"), Ok("done".to_string()));
        let _ = std::fs::remove_dir_all(dir);
    }
}
