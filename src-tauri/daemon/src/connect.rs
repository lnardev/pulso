//! The client side of the socket: the stdio bridge SSH runs, and `stop`.

use std::io::{self, Read, Write};
use std::net::Shutdown;
use std::os::unix::net::UnixStream;
use std::os::unix::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use pulso_daemon::{receive, send, Call, Message, Notice, Request, VERSION};

use crate::home::Home;

const START_TIMEOUT: Duration = Duration::from_secs(5);
const RETRY: Duration = Duration::from_millis(20);

/// Joins stdio to the daemon, starting it first if none answers.
pub fn bridge() -> Result<(), String> {
    let stream = reach(&Home::open()?)?;
    let mut upstream = stream.try_clone().map_err(|error| error.to_string())?;
    thread::spawn(move || {
        // Either way there is nothing more to send, and the daemon should know.
        let _ = io::copy(&mut io::stdin().lock(), &mut upstream);
        let _ = upstream.shutdown(Shutdown::Write);
    });
    pass_on(stream).map_err(|error| error.to_string())
}

/// Copies to stdout as it arrives: terminal output rarely ends in a newline.
fn pass_on(mut stream: UnixStream) -> io::Result<()> {
    let mut stdout = io::stdout().lock();
    let mut buffer = [0u8; 8 * 1024];
    loop {
        let count = stream.read(&mut buffer)?;
        if count == 0 {
            return Ok(());
        }
        stdout.write_all(&buffer[..count])?;
        stdout.flush()?;
    }
}

fn reach(home: &Home) -> Result<UnixStream, String> {
    if let Ok(stream) = UnixStream::connect(home.socket()) {
        return Ok(stream);
    }
    let mut daemon = start()?;
    let deadline = Instant::now() + START_TIMEOUT;
    loop {
        match UnixStream::connect(home.socket()) {
            Ok(stream) => return Ok(stream),
            Err(error) if Instant::now() > deadline => {
                return Err(format!("{}: {error}", home.socket().display()))
            }
            Err(_) => {}
        }
        match daemon.try_wait().map_err(|error| error.to_string())? {
            // Another held the lock; if it was one on its way out, try again.
            Some(status) if status.success() => daemon = start()?,
            Some(_) => return Err(why_it_failed(daemon)),
            None => {}
        }
        thread::sleep(RETRY);
    }
}

/// In its own process group, so that whatever ends `connect` leaves it running.
fn start() -> Result<Child, String> {
    let binary = std::env::current_exe().map_err(|error| error.to_string())?;
    Command::new(binary)
        .arg("serve")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .process_group(0)
        .spawn()
        .map_err(|error| error.to_string())
}

fn why_it_failed(daemon: Child) -> String {
    match daemon.wait_with_output() {
        Ok(output) => String::from_utf8_lossy(&output.stderr).trim().to_string(),
        Err(error) => error.to_string(),
    }
}

/// Ends every session and the daemon, returning once it has left.
pub fn stop() -> Result<(), String> {
    let Ok(mut stream) = UnixStream::connect(Home::open()?.socket()) else {
        println!("not running");
        return Ok(());
    };
    let fail = |error: io::Error| error.to_string();
    stream.set_read_timeout(Some(START_TIMEOUT)).map_err(fail)?;
    for (seq, request) in [Request::Hello { version: VERSION }, Request::Stop]
        .into_iter()
        .enumerate()
    {
        let call = Call {
            seq: seq as u64,
            request,
        };
        send(&mut stream, &Message::Control(call)).map_err(fail)?;
        match receive::<Notice>(&mut stream).map_err(fail)? {
            Some(Message::Control(Notice::Reply { result: Ok(_), .. })) => {}
            other => return Err(format!("the daemon did not agree to stop: {other:?}")),
        }
    }
    // Ends when the daemon's process does.
    io::copy(&mut stream, &mut io::sink()).map_err(fail)?;
    Ok(())
}
