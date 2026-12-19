//! The real binary: `connect` starts `serve`, and sessions outlive `connect`.
#![cfg(unix)]

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Output, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Receiver};
use std::thread;
use std::time::{Duration, Instant};

use pulso_daemon::{receive, send, Answer, Call, Message, Notice, Request, SessionInfo, VERSION};

const BINARY: &str = env!("CARGO_BIN_EXE_pulso-daemon");
const TIMEOUT: Duration = Duration::from_secs(10);

/// A home directory of its own, so each test has its own daemon.
struct Home(PathBuf);

impl Home {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let number = NEXT.fetch_add(1, Ordering::Relaxed);
        // Short: a socket path has about a hundred bytes to fit in.
        let path = std::env::temp_dir().join(format!("pd{}-{number}", std::process::id()));
        fs::create_dir_all(&path).expect("home");
        Self(path)
    }

    fn command(&self, subcommand: &str) -> Command {
        let mut command = Command::new(BINARY);
        command
            .arg(subcommand)
            .env("HOME", &self.0)
            .env("SHELL", "/bin/sh");
        command
    }

    fn run(&self, subcommand: &str) -> Output {
        self.command(subcommand)
            .stdin(Stdio::null())
            .output()
            .expect("run")
    }

    fn socket(&self) -> PathBuf {
        self.0.join(".pulso/daemon.sock")
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        // Leave no daemon behind; there may be none.
        let _ = self.run("stop");
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// A client talking through `pulso-daemon connect`.
struct Client {
    child: Child,
    input: ChildStdin,
    messages: Receiver<Message<Notice>>,
    screen: Vec<u8>,
    seq: u64,
}

impl Client {
    fn connect(home: &Home) -> Self {
        let mut child = home
            .command("connect")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .expect("connect");
        let input = child.stdin.take().expect("stdin");
        let mut output = child.stdout.take().expect("stdout");
        let (sender, messages) = channel();
        thread::spawn(move || {
            while let Ok(Some(message)) = receive::<Notice>(&mut output) {
                if sender.send(message).is_err() {
                    break;
                }
            }
        });
        let mut client = Self {
            child,
            input,
            messages,
            screen: Vec::new(),
            seq: 0,
        };
        let hello = client.call(Request::Hello { version: VERSION });
        assert_eq!(hello, Ok(Answer::Done));
        client
    }

    fn take(&mut self) -> Option<(u64, Result<Answer, String>)> {
        match self.messages.recv_timeout(TIMEOUT).expect("a message") {
            Message::Control(Notice::Reply { seq, result }) => return Some((seq, result)),
            Message::Control(_) => {}
            Message::Data { bytes, .. } => self.screen.extend(bytes),
        }
        None
    }

    fn call(&mut self, request: Request) -> Result<Answer, String> {
        self.seq += 1;
        let call = Call {
            seq: self.seq,
            request,
        };
        send(&mut self.input, &Message::Control(call)).expect("send");
        loop {
            if let Some((seq, result)) = self.take() {
                assert_eq!(seq, self.seq);
                return result;
            }
        }
    }

    fn create(&mut self, id: &str) {
        let create = Request::Create {
            id: id.into(),
            cwd: None,
            cols: 80,
            rows: 24,
        };
        assert_eq!(self.call(create), Ok(Answer::Done));
        assert_eq!(
            self.call(Request::Attach { id: id.into() }),
            Ok(Answer::Done)
        );
    }

    fn type_in(&mut self, id: &str, text: &str) {
        let message: Message<Call> = Message::Data {
            id: id.into(),
            bytes: text.as_bytes().to_vec(),
        };
        send(&mut self.input, &message).expect("send");
    }

    fn read_until(&mut self, needle: &str) {
        while !String::from_utf8_lossy(&self.screen).contains(needle) {
            assert_eq!(self.take(), None);
        }
    }

    fn sessions(&mut self) -> Vec<String> {
        match self.call(Request::List) {
            Ok(Answer::Sessions(sessions)) => sessions
                .into_iter()
                .map(|SessionInfo { id, .. }| id)
                .collect(),
            other => panic!("not a list: {other:?}"),
        }
    }

    /// As a dropped SSH connection would end it.
    fn kill(mut self) {
        self.child.kill().expect("kill");
        self.child.wait().expect("wait");
    }
}

impl Drop for Client {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn wait_until(what: &str, mut done: impl FnMut() -> bool) {
    let deadline = Instant::now() + TIMEOUT;
    while !done() {
        assert!(Instant::now() < deadline, "never happened: {what}");
        thread::sleep(Duration::from_millis(20));
    }
}

fn is_running(pid: &str) -> bool {
    Command::new("/bin/kill")
        .args(["-0", pid])
        .stderr(Stdio::null())
        .status()
        .expect("kill -0")
        .success()
}

fn refusal(home: &Home) -> String {
    let output = home.run("connect");
    assert!(!output.status.success(), "connected");
    String::from_utf8_lossy(&output.stderr).into_owned()
}

#[test]
fn sessions_survive_the_connection_that_opened_them() {
    let home = Home::new();
    let mut first = Client::connect(&home);
    first.create("a");
    first.type_in("a", "kept=yes; echo one_$((1))\n");
    first.read_until("one_1");
    first.kill();

    let mut second = Client::connect(&home);
    assert_eq!(second.sessions(), ["a"]);
    assert_eq!(
        second.call(Request::Attach { id: "a".into() }),
        Ok(Answer::Done)
    );
    second.type_in("a", "echo two_$kept[$PULSO_AGENT_FILE]\n");
    second.read_until("two_yes[]");
}

#[test]
fn two_connections_at_once_share_one_daemon() {
    let home = Home::new();
    let start = |home: &Home| {
        thread::scope(|scope| {
            let one = scope.spawn(|| Client::connect(home));
            let other = scope.spawn(|| Client::connect(home));
            (one.join().expect("one"), other.join().expect("other"))
        })
    };
    let (mut one, mut other) = start(&home);
    one.create("a");
    assert_eq!(other.sessions(), ["a"]);
}

#[test]
fn a_directory_others_can_enter_is_refused() {
    let home = Home::new();
    drop(Client::connect(&home));
    let directory = home.0.join(".pulso");
    let mode = fs::metadata(&directory)
        .expect("directory")
        .permissions()
        .mode();
    assert_eq!(mode & 0o777, 0o700);

    assert!(home.run("stop").status.success());
    fs::set_permissions(&directory, fs::Permissions::from_mode(0o755)).expect("chmod");
    let reason = refusal(&home);
    assert!(reason.contains("permissions"), "{reason}");
}

#[test]
fn a_socket_left_by_a_dead_daemon_is_replaced() {
    let home = Home::new();
    let directory = home.0.join(".pulso");
    fs::create_dir(&directory).expect("directory");
    fs::set_permissions(&directory, fs::Permissions::from_mode(0o700)).expect("chmod");
    drop(UnixListener::bind(home.socket()).expect("bind"));
    assert!(home.socket().exists());

    let mut client = Client::connect(&home);
    assert_eq!(client.sessions(), Vec::<String>::new());
}

#[test]
fn a_home_that_cannot_hold_the_socket_says_why() {
    let home = Home::new();
    fs::set_permissions(&home.0, fs::Permissions::from_mode(0o500)).expect("chmod");
    let read_only = refusal(&home);
    fs::set_permissions(&home.0, fs::Permissions::from_mode(0o700)).expect("chmod");
    assert!(read_only.contains(".pulso"), "{read_only}");

    let long = Home(home.0.join("x".repeat(120)));
    fs::create_dir(&long.0).expect("long home");
    let too_long = refusal(&long);
    assert!(too_long.contains("daemon.sock"), "{too_long}");
}

#[test]
fn stop_ends_every_session_and_the_daemon() {
    let home = Home::new();
    let note = home.0.join("pid");
    let mut client = Client::connect(&home);
    client.create("a");
    client.type_in(
        "a",
        &format!("trap '' HUP; echo $$ > '{}'; sleep 30\n", note.display()),
    );
    let read = |note: &Path| fs::read_to_string(note).unwrap_or_default();
    wait_until("the shell writes its pid", || read(&note).ends_with('\n'));
    let shell = read(&note).trim().to_string();
    assert!(is_running(&shell));

    let stopped = home.run("stop");
    assert!(stopped.status.success(), "{stopped:?}");
    assert!(!home.socket().exists());
    wait_until("the shell ends", || !is_running(&shell));

    let again = home.run("stop");
    assert!(again.status.success());
    assert!(String::from_utf8_lossy(&again.stdout).contains("not running"));
}
