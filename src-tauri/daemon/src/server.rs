//! The sessions of one daemon and what each connected client may do with them.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use crate::protocol::{
    receive, send, Answer, Call, Message, Notice, Request, SessionInfo, VERSION,
};
use crate::ring::Ring;
use crate::session::{resolve_shell, Launch, PtySink, Sessions};

/// Output kept per session for whoever attaches next.
const HISTORY: usize = 1024 * 1024;
const HISTORY_CHUNK: usize = 64 * 1024;
const SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(2);
/// Names the file a Pulso terminal's agent hooks report to.
pub const AGENT_FILE_VARIABLE: &str = "PULSO_AGENT_FILE";

type Outbox = Sender<Message<Notice>>;

struct Client {
    connection: u64,
    outbox: Outbox,
}

impl Client {
    fn tell(&self, message: Message<Notice>) {
        // A client that is gone is detached when its connection ends.
        let _ = self.outbox.send(message);
    }
}

struct HubState {
    history: Ring,
    client: Option<Client>,
    /// An ended session is kept until a client kills it: a notice that was
    /// queued may never arrive.
    exited: bool,
    /// Its shell has been waited for.
    reaped: bool,
}

/// Where one session's output goes: its history, and the client attached to it.
struct Hub {
    id: String,
    state: Mutex<HubState>,
}

impl Hub {
    fn new(id: &str) -> Self {
        Self {
            id: id.to_string(),
            state: Mutex::new(HubState {
                history: Ring::new(HISTORY),
                client: None,
                exited: false,
                reaped: false,
            }),
        }
    }

    fn state(&self) -> MutexGuard<'_, HubState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn data(&self, bytes: &[u8]) -> Message<Notice> {
        Message::Data {
            id: self.id.clone(),
            bytes: bytes.to_vec(),
        }
    }

    fn exit_notice(&self) -> Message<Notice> {
        Message::Control(Notice::Exit {
            id: self.id.clone(),
        })
    }

    /// Tells whoever is attached that there is nothing more to come. Holding on
    /// to them would keep their connection open with nothing to say.
    fn end(&self) {
        let mut state = self.state();
        state.exited = true;
        if let Some(client) = state.client.take() {
            client.tell(self.exit_notice());
        }
    }

    /// Makes `client` the session's only one. The history goes out under the
    /// lock, so no output can fall between it and what follows.
    fn attach(&self, client: Client, sessions: &Sessions) {
        let mut state = self.state();
        if let Some(previous) = state.client.take() {
            if previous.connection != client.connection {
                previous.tell(Message::Control(Notice::Detached {
                    id: self.id.clone(),
                }));
            }
        }
        let history = state.history.contents();
        client.tell(Message::Control(Notice::Attached {
            id: self.id.clone(),
            history: history.len(),
        }));
        for chunk in history.chunks(HISTORY_CHUNK) {
            client.tell(self.data(chunk));
        }
        if state.exited {
            client.tell(self.exit_notice());
        } else {
            // Fails only if the session just ended, which `exit` then reports.
            let _ = sessions.watch(&self.id, true);
            state.client = Some(client);
        }
    }

    fn detach(&self, connection: u64, sessions: &Sessions) {
        let mut state = self.state();
        if state
            .client
            .as_ref()
            .is_some_and(|client| client.connection == connection)
        {
            state.client = None;
            // An ended session has nothing left to pause.
            let _ = sessions.watch(&self.id, false);
        }
    }

    fn is_attached(&self, connection: u64) -> bool {
        self.state()
            .client
            .as_ref()
            .is_some_and(|client| client.connection == connection)
    }
}

struct HubSink(Arc<Hub>);

impl PtySink for HubSink {
    fn output(&self, bytes: Vec<u8>) {
        let mut state = self.0.state();
        state.history.push(&bytes);
        if let Some(client) = &state.client {
            client.tell(self.0.data(&bytes));
        }
    }

    fn exit(&self) {
        self.0.state().reaped = true;
        self.0.end();
    }
}

struct Shared {
    /// What new sessions run.
    shell: String,
    sessions: Sessions,
    /// Locked before any hub, never while holding one.
    hubs: Mutex<HashMap<String, Arc<Hub>>>,
    next_connection: AtomicU64,
}

/// Keeps terminals running for clients that come and go.
#[derive(Clone)]
pub struct Server {
    shared: Arc<Shared>,
}

/// Runs the user's own shell.
impl Default for Server {
    fn default() -> Self {
        Self::with_shell(resolve_shell(std::env::var("SHELL").ok().as_deref()))
    }
}

impl Server {
    pub fn with_shell(shell: impl Into<String>) -> Self {
        Self {
            shared: Arc::new(Shared {
                shell: shell.into(),
                sessions: Sessions::default(),
                hubs: Mutex::default(),
                next_connection: AtomicU64::new(0),
            }),
        }
    }

    /// Serves one client until it closes or sends nonsense. Its sessions stay.
    /// Returns whether it asked the daemon to stop.
    pub fn connection(
        &self,
        mut reader: impl Read,
        mut writer: impl Write + Send + 'static,
    ) -> bool {
        let (outbox, pending) = channel::<Message<Notice>>();
        let sending = thread::spawn(move || {
            for message in pending {
                if send(&mut writer, &message).is_err() {
                    break;
                }
            }
        });
        let connection = self.shared.next_connection.fetch_add(1, Ordering::Relaxed);

        let stop = greet(&mut reader, &outbox) && self.listen(&mut reader, connection, &outbox);

        for hub in self.hubs().values() {
            hub.detach(connection, &self.shared.sessions);
        }
        drop(outbox);
        // The writer ends once every queued message is out or cannot be.
        let _ = sending.join();
        stop
    }

    /// Answers requests until there are none left, or one is to stop.
    fn listen(&self, reader: &mut impl Read, connection: u64, outbox: &Outbox) -> bool {
        while let Ok(Some(message)) = receive::<Call>(reader) {
            let stop = matches!(
                message,
                Message::Control(Call {
                    request: Request::Stop,
                    ..
                })
            );
            if !self.handle(message, connection, outbox) {
                break;
            }
            if stop {
                return true;
            }
        }
        false
    }

    /// Kills every session and waits, briefly, for the shells to be gone.
    pub fn shutdown(&self) {
        let hubs: Vec<Arc<Hub>> = self.hubs().values().cloned().collect();
        for hub in &hubs {
            // Another client may have killed it meanwhile.
            let _ = self.kill(&hub.id);
        }
        let deadline = Instant::now() + SHUTDOWN_TIMEOUT;
        while Instant::now() < deadline && !hubs.iter().all(|hub| hub.state().reaped) {
            thread::sleep(Duration::from_millis(20));
        }
    }

    fn hubs(&self) -> MutexGuard<'_, HashMap<String, Arc<Hub>>> {
        self.shared
            .hubs
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    fn hub(&self, id: &str) -> Result<Arc<Hub>, String> {
        self.hubs()
            .get(id)
            .cloned()
            .ok_or_else(|| "unknown session".to_string())
    }

    /// Returns whether the client can still be answered.
    fn handle(&self, message: Message<Call>, connection: u64, outbox: &Outbox) -> bool {
        match message {
            Message::Control(Call { seq, request }) => {
                let result = self.answer(request, connection, outbox);
                return reply(outbox, seq, result);
            }
            Message::Data { id, bytes } => {
                // Input carries no number to answer, so a refusal is silent.
                if self.attached(&id, connection).is_ok() {
                    let _ = self.shared.sessions.write(&id, bytes);
                }
            }
        }
        true
    }

    fn answer(&self, request: Request, connection: u64, outbox: &Outbox) -> Result<Answer, String> {
        let sessions = &self.shared.sessions;
        match request {
            // `listen` does the stopping, once the reply is on its way.
            Request::Hello { .. } | Request::Stop => {}
            Request::Create {
                id,
                cwd,
                cols,
                rows,
            } => self.create(&id, cwd, cols, rows)?,
            Request::Attach { id } => {
                let outbox = outbox.clone();
                self.hub(&id)?
                    .attach(Client { connection, outbox }, sessions);
            }
            Request::Detach { id } => self.hub(&id)?.detach(connection, sessions),
            Request::Ack { id, bytes } => {
                self.attached(&id, connection)?;
                sessions.ack(&id, bytes)?;
            }
            Request::Resize { id, cols, rows } => {
                self.attached(&id, connection)?;
                sessions.resize(&id, cols, rows)?;
            }
            Request::List => return Ok(Answer::Sessions(self.list())),
            Request::Kill { id } => self.kill(&id)?,
        }
        Ok(Answer::Done)
    }

    fn kill(&self, id: &str) -> Result<(), String> {
        // Held to the end, so no new session can take the id and be killed.
        let mut hubs = self.hubs();
        // Ended now: the shell's own end may arrive once the id is in use again.
        hubs.remove(id).ok_or("unknown session")?.end();
        // Fails when the shell had already ended by itself.
        let _ = self.shared.sessions.kill(id);
        Ok(())
    }

    fn attached(&self, id: &str, connection: u64) -> Result<(), String> {
        if self.hub(id)?.is_attached(connection) {
            Ok(())
        } else {
            Err("not attached".to_string())
        }
    }

    fn create(&self, id: &str, cwd: Option<String>, cols: u16, rows: u16) -> Result<(), String> {
        let mut hubs = self.hubs();
        if hubs.contains_key(id) {
            return Err("session already exists".to_string());
        }
        let cwd = cwd
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(PathBuf::from))
            .ok_or("no home directory")?;
        let launch = Launch {
            shell: &self.shared.shell,
            cwd: &cwd,
            cols,
            rows,
            notice: None,
            // A daemon started from a Pulso terminal must not pass its report on.
            env: vec![(AGENT_FILE_VARIABLE, None)],
        };
        let hub = Arc::new(Hub::new(id));
        self.shared
            .sessions
            .spawn(id, launch, HubSink(Arc::clone(&hub)))?;
        // Nobody is reading yet. Fails only if the shell already ended.
        let _ = self.shared.sessions.watch(id, false);
        hubs.insert(id.to_string(), hub);
        Ok(())
    }

    fn list(&self) -> Vec<SessionInfo> {
        let mut list: Vec<SessionInfo> = self
            .hubs()
            .values()
            .map(|hub| SessionInfo {
                id: hub.id.clone(),
                exited: hub.state().exited,
            })
            .collect();
        list.sort_by(|a, b| a.id.cmp(&b.id));
        list
    }
}

/// Returns false once the client's writer has given up.
fn reply(outbox: &Outbox, seq: u64, result: Result<Answer, String>) -> bool {
    outbox
        .send(Message::Control(Notice::Reply { seq, result }))
        .is_ok()
}

/// The first message must be a greeting in our version.
fn greet(reader: &mut impl Read, outbox: &Outbox) -> bool {
    let Ok(Some(Message::Control(Call { seq, request }))) = receive::<Call>(reader) else {
        return false;
    };
    let result = match request {
        Request::Hello { version: VERSION } => Ok(Answer::Done),
        Request::Hello { version } => Err(format!(
            "this daemon speaks version {VERSION}, not {version}"
        )),
        _ => Err("expected a greeting".to_string()),
    };
    let welcome = result.is_ok();
    reply(outbox, seq, result);
    welcome
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::protocol::{receive, send, Call, SessionInfo};
    use std::io::{ErrorKind, Write};
    use std::os::unix::net::UnixStream;
    use std::thread;

    const TIMEOUT: Duration = Duration::from_secs(10);

    struct Client {
        stream: UnixStream,
        seq: u64,
        /// Terminal output received so far.
        screen: Vec<u8>,
        /// Notices other than replies, in order of arrival.
        notices: Vec<Notice>,
        /// The server's side of the connection.
        served: thread::JoinHandle<()>,
    }

    impl Client {
        fn raw(server: &Server) -> Self {
            let (stream, theirs) = UnixStream::pair().expect("pair");
            stream.set_read_timeout(Some(TIMEOUT)).expect("timeout");
            let server = server.clone();
            let served = thread::spawn(move || {
                let reader = theirs.try_clone().expect("clone");
                server.connection(reader, theirs);
            });
            Self {
                stream,
                seq: 0,
                screen: Vec::new(),
                notices: Vec::new(),
                served,
            }
        }

        /// Hangs up and waits for the server to be done with the connection.
        fn close(self) {
            drop(self.stream);
            wait_until("the connection ends", || self.served.is_finished());
        }

        fn connect(server: &Server) -> Self {
            let mut client = Self::raw(server);
            let hello = client.call(Request::Hello { version: VERSION });
            assert_eq!(hello, Ok(Answer::Done));
            client
        }

        /// Takes one message in; returns the reply if that is what it was.
        fn take(&mut self) -> Option<(u64, Result<Answer, String>)> {
            match receive::<Notice>(&mut self.stream).expect("receive") {
                Some(Message::Control(Notice::Reply { seq, result })) => {
                    return Some((seq, result))
                }
                Some(Message::Control(notice)) => self.notices.push(notice),
                Some(Message::Data { bytes, .. }) => self.screen.extend(bytes),
                None => panic!("the server closed the connection"),
            }
            None
        }

        fn call(&mut self, request: Request) -> Result<Answer, String> {
            self.seq += 1;
            let call = Call {
                seq: self.seq,
                request,
            };
            send(&mut self.stream, &Message::Control(call)).expect("send");
            loop {
                if let Some((seq, result)) = self.take() {
                    assert_eq!(seq, self.seq);
                    return result;
                }
            }
        }

        /// Creates a session running `/bin/sh` and attaches to it.
        fn open(&mut self, id: &str) {
            let create = Request::Create {
                id: id.into(),
                cwd: Some(std::env::temp_dir().display().to_string()),
                cols: 80,
                rows: 24,
            };
            assert_eq!(self.call(create), Ok(Answer::Done));
            assert_eq!(self.attach(id), Ok(Answer::Done));
        }

        fn attach(&mut self, id: &str) -> Result<Answer, String> {
            self.call(Request::Attach { id: id.into() })
        }

        fn type_in(&mut self, id: &str, text: &str) {
            let message: Message<Call> = Message::Data {
                id: id.into(),
                bytes: text.as_bytes().to_vec(),
            };
            send(&mut self.stream, &message).expect("send");
        }

        fn sees(&self, needle: &str) -> bool {
            String::from_utf8_lossy(&self.screen).contains(needle)
        }

        fn read_until(&mut self, needle: &str) {
            let deadline = Instant::now() + TIMEOUT;
            while !self.sees(needle) {
                assert!(Instant::now() < deadline, "never saw {needle:?}");
                assert_eq!(self.take(), None);
            }
        }

        fn wait_for(&mut self, notice: Notice) {
            while !self.notices.contains(&notice) {
                assert_eq!(self.take(), None);
            }
        }

        /// Reads without acknowledging until nothing arrives for a while.
        fn read_until_quiet(&mut self) {
            let quiet = Some(Duration::from_millis(500));
            self.stream.set_read_timeout(quiet).expect("timeout");
            while self.screen.len() < 4 * 1024 * 1024 {
                // The server writes whole frames, so a quiet wait falls between two.
                match receive::<Notice>(&mut self.stream) {
                    Ok(Some(Message::Data { bytes, .. })) => self.screen.extend(bytes),
                    Err(error) if error.kind() == ErrorKind::WouldBlock => break,
                    other => panic!("unexpected: {other:?}"),
                }
            }
            self.stream
                .set_read_timeout(Some(TIMEOUT))
                .expect("timeout");
        }

        fn sessions(&mut self) -> Vec<SessionInfo> {
            match self.call(Request::List) {
                Ok(Answer::Sessions(sessions)) => sessions,
                other => panic!("not a list: {other:?}"),
            }
        }
    }

    fn info(id: &str, exited: bool) -> SessionInfo {
        SessionInfo {
            id: id.into(),
            exited,
        }
    }

    fn wait_until(what: &str, mut done: impl FnMut() -> bool) {
        let deadline = Instant::now() + TIMEOUT;
        while !done() {
            assert!(Instant::now() < deadline, "never happened: {what}");
            thread::sleep(Duration::from_millis(20));
        }
    }

    #[test]
    fn the_process_outlives_its_client_and_history_comes_back() {
        let server = Server::with_shell("/bin/sh");
        let mut first = Client::connect(&server);
        first.open("a");
        first.type_in("a", "kept=yes; echo one_$((1))\n");
        first.read_until("one_1");
        drop(first);

        let mut second = Client::connect(&server);
        assert_eq!(second.sessions(), [info("a", false)]);
        assert_eq!(second.attach("a"), Ok(Answer::Done));
        assert!(second.sees("one_1"), "history comes with the attach");
        second.type_in("a", "echo two_$kept\n");
        second.read_until("two_yes");
        let screen = String::from_utf8_lossy(&second.screen).into_owned();
        assert_eq!(screen.matches("one_1").count(), 1, "{screen:?}");
    }

    #[test]
    fn without_a_client_output_never_blocks_the_process() {
        let done = std::env::temp_dir().join(format!("pulso-detached-{}", std::process::id()));
        let server = Server::with_shell("/bin/sh");
        let mut first = Client::connect(&server);
        first.open("a");
        first.type_in(
            "a",
            &format!(
                "sleep 0.3; head -c 3000000 /dev/zero | tr '\\0' x; touch '{}'\n",
                done.display()
            ),
        );
        assert_eq!(
            first.call(Request::Detach { id: "a".into() }),
            Ok(Answer::Done)
        );

        wait_until("the command finishes", || done.exists());
        let _ = std::fs::remove_file(&done);
        let mut second = Client::connect(&server);
        assert_eq!(second.attach("a"), Ok(Answer::Done));
        let kept = second.screen.len();
        assert!(kept > 900_000 && kept <= HISTORY, "{kept}");
    }

    #[test]
    fn an_attached_client_holds_output_back_until_it_acknowledges() {
        let server = Server::with_shell("/bin/sh");
        let mut client = Client::connect(&server);
        client.open("a");
        client.type_in("a", "yes\n");
        client.read_until_quiet();
        let paused_at = client.screen.len();
        assert!(paused_at < 1024 * 1024, "never paused: {paused_at}");

        let ack = Request::Ack {
            id: "a".into(),
            bytes: paused_at,
        };
        assert_eq!(client.call(ack), Ok(Answer::Done));
        while client.screen.len() == paused_at {
            assert_eq!(client.take(), None);
        }
        assert_eq!(
            client.call(Request::Kill { id: "a".into() }),
            Ok(Answer::Done)
        );
    }

    #[test]
    fn the_latest_client_takes_the_session_over() {
        let server = Server::with_shell("/bin/sh");
        let mut first = Client::connect(&server);
        first.open("a");
        let mut second = Client::connect(&server);
        assert_eq!(second.attach("a"), Ok(Answer::Done));
        first.wait_for(Notice::Detached { id: "a".into() });

        let refused = Err("not attached".to_string());
        let resize = Request::Resize {
            id: "a".into(),
            cols: 10,
            rows: 10,
        };
        assert_eq!(first.call(resize), refused);
        first.type_in("a", "echo intruder_$((1))\n");
        // The reply proves the line before it has been dealt with.
        first.sessions();
        second.type_in("a", "stty size; echo owner_$((1))\n");
        second.read_until("owner_1");
        assert!(second.sees("24 80"));
        assert!(!second.sees("intruder_1"));
    }

    fn attached(id: &str, history: usize) -> Notice {
        Notice::Attached {
            id: id.into(),
            history,
        }
    }

    #[test]
    fn an_attach_says_how_much_of_what_follows_is_history() {
        let server = Server::with_shell("/bin/sh");
        let mut first = Client::connect(&server);
        first.open("a");
        assert_eq!(first.notices, [attached("a", 0)]);
        first.type_in("a", "echo one_$((1))\n");
        first.read_until("one_1");
        first.close();

        let mut second = Client::connect(&server);
        assert_eq!(second.attach("a"), Ok(Answer::Done));
        let [Notice::Attached { history, .. }] = second.notices[..] else {
            panic!("no size before the history: {:?}", second.notices);
        };
        assert!(history > 0 && history <= second.screen.len(), "{history}");
        assert!(String::from_utf8_lossy(&second.screen[..history]).contains("one_1"));
    }

    #[test]
    fn a_session_that_ended_stays_until_it_is_killed() {
        let server = Server::with_shell("/bin/sh");
        let mut first = Client::connect(&server);
        first.open("a");
        first.type_in("a", "sleep 0.3; echo bye_$((1)); exit\n");
        // Gone without reading a thing, as over a link that dropped.
        first.close();

        for _ in 0..2 {
            let mut client = Client::connect(&server);
            wait_until("the shell ends", || client.sessions() == [info("a", true)]);
            assert_eq!(client.attach("a"), Ok(Answer::Done));
            assert!(client.sees("bye_1"));
            assert_eq!(
                client.notices.last(),
                Some(&Notice::Exit { id: "a".into() })
            );
        }
        let mut last = Client::connect(&server);
        assert_eq!(
            last.call(Request::Kill { id: "a".into() }),
            Ok(Answer::Done)
        );
        assert_eq!(last.sessions(), []);
    }

    #[test]
    fn a_connection_ends_even_while_its_ended_session_is_still_held() {
        let server = Server::with_shell("/bin/sh");
        let mut attached_before = Client::connect(&server);
        attached_before.open("a");
        // Stands for the output thread a background job can keep alive.
        let _held = server.hub("a").expect("hub");
        attached_before.type_in("a", "exit\n");
        attached_before.wait_for(Notice::Exit { id: "a".into() });
        attached_before.close();

        let mut attached_after = Client::connect(&server);
        assert_eq!(attached_after.attach("a"), Ok(Answer::Done));
        attached_after.close();
    }

    #[test]
    fn a_connection_that_cannot_be_written_to_is_closed() {
        struct Broken;
        impl Write for Broken {
            fn write(&mut self, _: &[u8]) -> std::io::Result<usize> {
                Err(ErrorKind::BrokenPipe.into())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }
        let (mut mine, theirs) = UnixStream::pair().expect("pair");
        let server = Server::with_shell("/bin/sh");
        let served = thread::spawn(move || server.connection(theirs, Broken));
        let mut ask = |request| {
            // Fails once the server has hung up, which is what this waits for.
            let _ = send(&mut mine, &Message::Control(Call { seq: 1, request }));
        };
        ask(Request::Hello { version: VERSION });
        wait_until("the connection ends", || {
            ask(Request::List);
            served.is_finished()
        });
    }

    #[test]
    fn an_id_too_long_to_frame_is_refused() {
        let server = Server::with_shell("/bin/sh");
        let mut client = Client::connect(&server);
        let create = Request::Create {
            id: "a".repeat(65),
            cwd: None,
            cols: 80,
            rows: 24,
        };
        assert_eq!(client.call(create), Err("invalid session id".to_string()));
    }

    #[test]
    fn create_resize_and_kill_answer_for_each_case() {
        let server = Server::with_shell("/bin/sh");
        let mut client = Client::connect(&server);
        client.open("a");
        let create = |id: &str, cwd: Option<&str>| Request::Create {
            id: id.into(),
            cwd: cwd.map(Into::into),
            cols: 80,
            rows: 24,
        };
        let exists = Err("session already exists".to_string());
        assert_eq!(client.call(create("a", None)), exists);
        let invalid = Err("invalid session id".to_string());
        assert_eq!(client.call(create("a b", None)), invalid);
        assert!(client.call(create("b", Some("/nope/dir"))).is_err());
        assert_eq!(client.sessions(), [info("a", false)]);

        let resize = Request::Resize {
            id: "a".into(),
            cols: 101,
            rows: 37,
        };
        assert_eq!(client.call(resize), Ok(Answer::Done));
        client.type_in("a", "stty size\n");
        client.read_until("37 101");

        assert_eq!(
            client.call(Request::Kill { id: "a".into() }),
            Ok(Answer::Done)
        );
        client.wait_for(Notice::Exit { id: "a".into() });
        assert_eq!(client.sessions(), []);
        let unknown = Err("unknown session".to_string());
        assert_eq!(client.call(Request::Kill { id: "a".into() }), unknown);
        assert_eq!(client.attach("a"), unknown);
    }

    #[test]
    fn a_killed_session_says_nothing_to_its_successor() {
        let server = Server::with_shell("/bin/sh");
        let mut client = Client::connect(&server);
        client.open("a");
        assert_eq!(
            client.call(Request::Kill { id: "a".into() }),
            Ok(Answer::Done)
        );
        client.open("a");
        // Long enough for the first shell to be reaped.
        thread::sleep(Duration::from_secs(1));
        assert_eq!(client.sessions(), [info("a", false)]);
        let ended = Notice::Exit { id: "a".into() };
        assert_eq!(client.notices, [attached("a", 0), ended, attached("a", 0)]);
    }

    fn closed(client: &mut Client) -> bool {
        matches!(receive::<Notice>(&mut client.stream), Ok(None))
    }

    #[test]
    fn another_version_or_no_greeting_is_refused() {
        let server = Server::with_shell("/bin/sh");
        let mut newer = Client::raw(&server);
        let refused = newer.call(Request::Hello { version: 99 });
        let reason = format!("this daemon speaks version {VERSION}, not 99");
        assert_eq!(refused, Err(reason));
        assert!(closed(&mut newer));

        let mut silent = Client::raw(&server);
        assert_eq!(
            silent.call(Request::List),
            Err("expected a greeting".into())
        );
        assert!(closed(&mut silent));
    }

    #[test]
    fn a_frame_too_long_ends_the_connection_and_not_the_session() {
        let server = Server::with_shell("/bin/sh");
        let mut client = Client::connect(&server);
        client.open("a");
        client
            .stream
            .write_all(&u32::MAX.to_be_bytes())
            .expect("write");
        while matches!(receive::<Notice>(&mut client.stream), Ok(Some(_))) {}

        let mut next = Client::connect(&server);
        assert_eq!(next.sessions(), [info("a", false)]);
    }
}
