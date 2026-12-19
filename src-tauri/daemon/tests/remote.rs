//! A remote session over `pulso-daemon connect`, standing in for SSH.
#![cfg(unix)]

mod common;

use std::fs;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::time::{Duration, Instant};

use common::{wait_until, Home, BINARY, TIMEOUT};
use pulso_daemon::{
    receive, send, Answer, Call, Link, Message, Notice, PtySink, RemoteSession, RemoteSink,
    Request, Timing,
};

#[derive(Debug, PartialEq)]
enum Event {
    Output(Vec<u8>),
    History(Vec<u8>),
    Link(Link),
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

impl RemoteSink for Events {
    fn history(&self, bytes: Vec<u8>) {
        let _ = self.0.send(Event::History(bytes));
    }
    fn link(&self, link: Link) {
        let _ = self.0.send(Event::Link(link));
    }
}

const QUICK: Timing = Timing {
    handshake: Duration::from_secs(5),
    first_retry: Duration::from_millis(100),
    longest_retry: Duration::from_millis(400),
};

/// Runs `connect` through a shell that notes its pid, and refuses while the
/// `down` file exists.
fn dial(home: &Home) -> impl Fn() -> Command + Send + 'static {
    let directory = home.0.clone();
    move || {
        let mut command = Command::new("/bin/sh");
        command
            .args([
                "-c",
                "[ -e \"$HOME/down\" ] && { echo network is down >&2; exit 1; }\n\
                 echo $$ > \"$HOME/transport\"; exec \"$0\" connect",
                BINARY,
            ])
            .env("HOME", &directory)
            .env("SHELL", "/bin/sh");
        command
    }
}

fn open(
    dial: impl Fn() -> Command + Send + 'static,
    timing: Timing,
) -> (RemoteSession, Receiver<Event>) {
    let (sender, events) = channel();
    let session = RemoteSession::open(dial, "a", 80, 24, timing, Events(sender));
    (session, events)
}

/// Gathers what arrives until `done` likes it.
fn until(events: &Receiver<Event>, mut done: impl FnMut(&Event) -> bool) -> String {
    let deadline = Instant::now() + TIMEOUT;
    let mut seen = String::new();
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        let event = events.recv_timeout(left).expect("an event");
        if let Event::Output(bytes) | Event::History(bytes) = &event {
            seen.push_str(&String::from_utf8_lossy(bytes));
        }
        if done(&event) {
            return seen;
        }
    }
}

fn read_until(events: &Receiver<Event>, needle: &str) {
    let mut seen = String::new();
    until(events, |event| {
        if let Event::Output(bytes) | Event::History(bytes) = event {
            seen.push_str(&String::from_utf8_lossy(bytes));
        }
        seen.contains(needle)
    });
}

fn connected(events: &Receiver<Event>) {
    until(events, |event| *event == Event::Link(Link::Connected));
}

fn reconnecting(events: &Receiver<Event>) -> String {
    let mut reason = String::new();
    until(events, |event| match event {
        Event::Link(Link::Reconnecting(why)) => {
            reason = why.clone();
            true
        }
        _ => false,
    });
    reason
}

fn transport(home: &Home) -> String {
    fs::read_to_string(home.0.join("transport"))
        .expect("pid")
        .trim()
        .to_string()
}

fn signal(signal: &str, pid: &str) -> bool {
    Command::new("/bin/kill")
        .args([signal, pid])
        .stderr(Stdio::null())
        .status()
        .expect("kill")
        .success()
}

/// The daemon forgets a session once it has been killed.
fn forgotten(home: &Home) -> bool {
    let (session, events) = open_existing(home);
    let gone = loop {
        match events.recv_timeout(TIMEOUT).expect("an event") {
            Event::Exit => break false,
            Event::Link(Link::Connected) => break true,
            _ => {}
        }
    };
    // A fresh `create` succeeded, so the id was free.
    session.kill();
    gone
}

fn open_existing(home: &Home) -> (RemoteSession, Receiver<Event>) {
    open(dial(home), QUICK)
}

#[test]
fn it_behaves_as_a_terminal_and_is_forgotten_once_it_ends() {
    let home = Home::new();
    let (session, events) = open(dial(&home), QUICK);
    connected(&events);
    session.resize(101, 37);
    session
        .write("stty size; echo one_$((1))\n")
        .expect("write");
    read_until(&events, "one_1");
    session.ack(10);
    session.write("echo last_$((1)); exit\n").expect("write");

    let said = until(&events, |event| *event == Event::Exit);

    assert!(said.contains("last_1"), "{said:?}");
    assert!(forgotten(&home));
}

#[test]
fn a_dropped_transport_comes_back_with_the_history() {
    let home = Home::new();
    let (session, events) = open(dial(&home), QUICK);
    connected(&events);
    session.write("kept=yes; echo one_$((1))\n").expect("write");
    read_until(&events, "one_1");

    fs::write(home.0.join("down"), "").expect("cut");
    assert!(signal("-KILL", &transport(&home)));
    reconnecting(&events);
    assert!(session.write("lost\n").is_err(), "input must not queue up");
    assert!(reconnecting(&events).contains("network is down"));
    fs::remove_file(home.0.join("down")).expect("mend");

    let mut history = Vec::new();
    until(&events, |event| {
        if let Event::History(bytes) = event {
            history = bytes.clone();
        }
        *event == Event::Link(Link::Connected)
    });
    assert!(String::from_utf8_lossy(&history).contains("one_1"));
    session.write("echo two_$kept\n").expect("write");
    read_until(&events, "two_yes");
    session.kill();
}

#[test]
fn closing_it_while_disconnected_kills_it_on_the_way_back() {
    let home = Home::new();
    let note = home.0.join("shell");
    let (session, events) = open(dial(&home), QUICK);
    connected(&events);
    let command = format!("echo $$ > '{}'\n", note.display());
    session.write(&command).expect("write");
    wait_until("the shell writes its pid", || {
        fs::read_to_string(&note).is_ok_and(|pid| pid.ends_with('\n'))
    });
    let shell = fs::read_to_string(&note).expect("pid").trim().to_string();

    fs::write(home.0.join("down"), "").expect("cut");
    assert!(signal("-KILL", &transport(&home)));
    reconnecting(&events);
    session.kill();
    assert!(signal("-0", &shell), "nothing can have reached it yet");
    fs::remove_file(home.0.join("down")).expect("mend");

    wait_until("the shell is killed", || !signal("-0", &shell));
}

#[test]
fn detaching_leaves_no_child_and_keeps_the_session() {
    let home = Home::new();
    let (session, events) = open(dial(&home), QUICK);
    connected(&events);
    session.write("kept=yes; echo set_$((1))\n").expect("write");
    // Input still on its way when the transport stops would be lost.
    read_until(&events, "set_1");
    let pid = transport(&home);

    session.detach();

    assert!(!signal("-0", &pid), "the transport is still there");
    let (again, events) = open_existing(&home);
    connected(&events);
    again.write("echo still_$kept\n").expect("write");
    read_until(&events, "still_yes");
    again.kill();
}

#[test]
fn a_transport_that_never_answers_is_given_up_on() {
    let silent = || {
        let mut command = Command::new("sleep");
        command.arg("30");
        command
    };
    let timing = Timing {
        handshake: Duration::from_millis(200),
        ..QUICK
    };
    let started = Instant::now();

    let (session, events) = open(silent, timing);
    assert!(
        started.elapsed() < Duration::from_millis(100),
        "open must not wait"
    );
    reconnecting(&events);

    assert!(started.elapsed() < Duration::from_secs(5));
    session.detach();
}

#[test]
fn a_daemon_of_another_version_is_not_retried() {
    let home = Home::new();
    let reason = "this daemon speaks version 2, not 1".to_string();
    let mut frame = Vec::new();
    let reply = Notice::Reply {
        seq: 1,
        result: Err(reason.clone()),
    };
    send(&mut frame, &Message::Control(reply)).expect("frame");
    let file = home.0.join("frame");
    fs::write(&file, frame).expect("frame");
    let newer = move || {
        let mut command = Command::new("/bin/sh");
        command
            .args(["-c", "cat \"$0\"; cat >/dev/null"])
            .arg(&file);
        command
    };

    let (_session, events) = open(newer, QUICK);

    until(&events, |event| {
        *event == Event::Link(Link::Failed(reason.clone()))
    });
}

/// A pretend daemon: each run of the command runs the next script, in the home
/// directory, and the last one repeats.
fn scripted(home: &Home, scripts: &[&str]) -> impl Fn() -> Command + Send + 'static {
    let directory = home.0.clone();
    let scripts: Vec<String> = scripts.iter().map(|script| script.to_string()).collect();
    let runs = AtomicUsize::new(0);
    move || {
        let run = runs.fetch_add(1, Ordering::Relaxed).min(scripts.len() - 1);
        let mut command = Command::new("/bin/sh");
        command.args(["-c", &scripts[run]]).current_dir(&directory);
        command
    }
}

fn frames(home: &Home, name: &str, messages: &[Message<Notice>]) {
    let mut wire = Vec::new();
    for message in messages {
        send(&mut wire, message).expect("frame");
    }
    fs::write(home.0.join(name), wire).expect("frames");
}

fn answer(seq: u64, result: Result<Answer, String>) -> Message<Notice> {
    Message::Control(Notice::Reply { seq, result })
}

fn exists(seq: u64) -> Message<Notice> {
    answer(seq, Err("session already exists".into()))
}

fn attached(history: usize) -> Message<Notice> {
    let id = "a".to_string();
    Message::Control(Notice::Attached { id, history })
}

/// Whether a script's record of its input holds a kill.
fn asked_to_kill(home: &Home, record: &str) -> bool {
    let wire = fs::read(home.0.join(record)).unwrap_or_default();
    let mut reader = wire.as_slice();
    while let Ok(Some(message)) = receive::<Call>(&mut reader) {
        let kill = Request::Kill { id: "a".into() };
        if matches!(message, Message::Control(Call { request, .. }) if request == kill) {
            return true;
        }
    }
    false
}

#[test]
fn closing_it_while_it_attaches_still_kills_it() {
    let home = Home::new();
    let done = answer(1, Ok(Answer::Done));
    frames(&home, "greeting", &[done, exists(2), attached(0)]);
    frames(&home, "reply", &[answer(3, Ok(Answer::Done))]);
    let script = "cat greeting; while [ ! -e go ]; do sleep 0.02; done; cat reply; cat > record";
    let (session, events) = open(scripted(&home, &[script]), QUICK);
    until(&events, |event| *event == Event::History(Vec::new()));

    session.kill();
    fs::write(home.0.join("go"), "").expect("go");

    wait_until("a kill is sent", || asked_to_kill(&home, "record"));
    session.detach();
}

#[test]
fn a_kill_is_retried_until_the_daemon_answers_it() {
    let home = Home::new();
    let done = |seq| answer(seq, Ok(Answer::Done));
    // The reply to `create` is lost, and then so is the reply to `kill`.
    frames(&home, "first", &[done(1)]);
    frames(&home, "second", &[done(3), exists(4)]);
    frames(&home, "third", &[done(6)]);
    frames(&home, "last", &[done(7)]);
    // Unlike the others, it takes in the request before answering it.
    let third = "exec 3<&0; cat <&3 > record & cat third; sleep 0.3; cat last; wait";
    let dial = scripted(&home, &["cat first", "cat second", third]);
    let timing = Timing {
        first_retry: Duration::from_millis(300),
        ..QUICK
    };
    let (session, events) = open(dial, timing);
    reconnecting(&events);

    session.kill();
    reconnecting(&events);
    until(&events, |event| *event == Event::Exit);

    wait_until("a kill is sent", || asked_to_kill(&home, "record"));
}

#[test]
fn history_that_is_still_arriving_is_not_given_up_on() {
    let home = Home::new();
    let done = answer(1, Ok(Answer::Done));
    let data = || Message::Data {
        id: "a".to_string(),
        bytes: b"x".to_vec(),
    };
    frames(&home, "start", &[done, exists(2), attached(3)]);
    frames(&home, "one", &[data()]);
    frames(&home, "end", &[answer(3, Ok(Answer::Done))]);
    let script = "cat start; for i in 1 2 3; do sleep 0.2; cat one; done; cat end; cat >/dev/null";
    let timing = Timing {
        handshake: Duration::from_millis(400),
        ..QUICK
    };
    let (session, events) = open(scripted(&home, &[script]), timing);

    until(&events, |event| {
        assert!(
            !matches!(event, Event::Link(Link::Reconnecting(_))),
            "{event:?}"
        );
        *event == Event::Link(Link::Connected)
    });
    session.detach();
}

#[test]
fn closing_while_waiting_to_retry_reconnects_at_once_to_end_the_session() {
    let home = Home::new();
    let patient = Timing {
        first_retry: Duration::from_secs(60),
        longest_retry: Duration::from_secs(60),
        ..QUICK
    };
    let (session, events) = open(dial(&home), patient);
    connected(&events);
    fs::write(home.0.join("down"), "").expect("cut");
    assert!(signal("-KILL", &transport(&home)));
    reconnecting(&events);
    fs::remove_file(home.0.join("down")).expect("mend");

    session.kill();

    until(&events, |event| *event == Event::Exit);
    assert!(session.wait_finished(TIMEOUT), "the client is still at it");
}

#[test]
fn the_sessions_left_on_a_machine_can_be_listed() {
    let home = Home::new();
    let (session, events) = open(dial(&home), QUICK);
    connected(&events);
    session.detach();

    let found = pulso_daemon::list(dial(&home)(), TIMEOUT).expect("list");

    let ids: Vec<_> = found.iter().map(|info| info.id.as_str()).collect();
    assert_eq!(ids, ["a"]);
}

#[test]
fn listing_gives_up_on_a_machine_that_does_not_answer() {
    let mut silent = Command::new("/bin/sh");
    silent.args(["-c", "exec sleep 30"]);

    let listed = pulso_daemon::list(silent, Duration::from_millis(200));

    assert!(listed.is_err());
}

fn resume(
    dial: impl Fn() -> Command + Send + 'static,
    size: (u16, u16),
) -> (RemoteSession, Receiver<Event>) {
    let (sender, events) = channel();
    let session = RemoteSession::resume(dial, "a", size.0, size.1, QUICK, Events(sender));
    (session, events)
}

/// Leaves session `a` running, with nobody attached.
fn left_behind(home: &Home) {
    let (session, events) = open(dial(home), QUICK);
    connected(&events);
    session.detach();
}

fn listed(home: &Home) -> usize {
    pulso_daemon::list(dial(home)(), TIMEOUT)
        .expect("list")
        .len()
}

#[test]
fn taking_up_a_session_that_is_gone_ends_instead_of_starting_another() {
    let home = Home::new();

    let (_session, events) = resume(dial(&home), (80, 24));

    until(&events, |event| *event == Event::Exit);
    assert_eq!(listed(&home), 0);
}

#[test]
fn closing_a_session_taken_up_while_unreachable_still_ends_it() {
    let home = Home::new();
    left_behind(&home);
    fs::write(home.0.join("down"), "").expect("cut");
    let (session, events) = resume(dial(&home), (80, 24));
    reconnecting(&events);

    fs::remove_file(home.0.join("down")).expect("mend");
    session.kill();

    assert!(session.wait_finished(TIMEOUT));
    assert_eq!(listed(&home), 0);
}

#[test]
fn a_session_taken_up_without_a_size_keeps_the_one_it_has() {
    let home = Home::new();
    left_behind(&home);

    let (session, events) = resume(dial(&home), (0, 0));
    connected(&events);
    session.write("stty size\n").expect("write");

    read_until(&events, "24 80");
}
