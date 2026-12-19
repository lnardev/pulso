//! The background daemon: one per home directory.

use std::fs::{self, File, TryLockError};
use std::io::ErrorKind;
use std::os::unix::net::{UnixListener, UnixStream};
use std::thread;

use pulso_daemon::Server;

use crate::home::Home;

/// Serves until a client asks it to stop. Returns at once if a daemon already
/// does, since two starts can race.
pub fn run() -> Result<(), String> {
    let home = Home::open()?;
    let lock = File::create(home.lock()).map_err(|error| error.to_string())?;
    match lock.try_lock() {
        Ok(()) => {}
        Err(TryLockError::WouldBlock) => return Ok(()),
        Err(TryLockError::Error(error)) => return Err(error.to_string()),
    }

    let socket = home.socket();
    let fail = |error: std::io::Error| format!("{}: {error}", socket.display());
    // Holding the lock, a socket still there belongs to a daemon that died.
    match fs::remove_file(&socket) {
        Err(error) if error.kind() != ErrorKind::NotFound => return Err(fail(error)),
        _ => {}
    }
    let listener = UnixListener::bind(&socket).map_err(fail)?;

    let server = Server::default();
    for stream in listener.incoming() {
        // A client that gave up before being accepted is no reason to stop.
        let Ok(stream) = stream else { continue };
        let server = server.clone();
        let socket = socket.clone();
        thread::spawn(move || {
            if serve(&server, &stream) {
                // Gone first, so no one else connects to a daemon that is leaving.
                let _ = fs::remove_file(&socket);
                server.shutdown();
                // Open until here: the client that asked sees us leave.
                std::process::exit(0);
            }
        });
    }
    Ok(())
}

/// Returns whether the client asked the daemon to stop.
fn serve(server: &Server, stream: &UnixStream) -> bool {
    match (stream.try_clone(), stream.try_clone()) {
        (Ok(reader), Ok(writer)) => server.connection(reader, writer),
        _ => false,
    }
}
