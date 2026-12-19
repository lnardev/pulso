//! What the integration tests share.

use std::fs;
use std::path::PathBuf;
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;
use std::time::{Duration, Instant};

pub const BINARY: &str = env!("CARGO_BIN_EXE_pulso-daemon");
pub const TIMEOUT: Duration = Duration::from_secs(10);

/// A home directory of its own, so each test has its own daemon.
pub struct Home(pub PathBuf);

impl Home {
    pub fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let number = NEXT.fetch_add(1, Ordering::Relaxed);
        // Short: a socket path has about a hundred bytes to fit in.
        let path = std::env::temp_dir().join(format!("pd{}-{number}", std::process::id()));
        fs::create_dir_all(&path).expect("home");
        Self(path)
    }

    pub fn command(&self, subcommand: &str) -> Command {
        let mut command = Command::new(BINARY);
        command
            .arg(subcommand)
            .env("HOME", &self.0)
            .env("SHELL", "/bin/sh");
        command
    }

    pub fn run(&self, subcommand: &str) -> Output {
        self.command(subcommand)
            .stdin(Stdio::null())
            .output()
            .expect("run")
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        // Leave no daemon behind; there may be none.
        let _ = self.run("stop");
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub fn wait_until(what: &str, mut done: impl FnMut() -> bool) {
    let deadline = Instant::now() + TIMEOUT;
    while !done() {
        assert!(Instant::now() < deadline, "never happened: {what}");
        thread::sleep(Duration::from_millis(20));
    }
}
