//! Terminals on other machines: how to reach their daemon and the handles to them.

use std::collections::HashMap;
use std::path::Path;
use std::process::Command;
use std::time::{Duration, Instant};

use pulso_daemon::RemoteSession;
use serde::Deserialize;

use crate::machines::{ssh_command, Target};

/// Relative to the home directory, where `ssh` runs commands.
const BRIDGE: &str = ".pulso/bin/pulso-daemon connect";

const LIST_TIMEOUT: Duration = Duration::from_secs(20);
/// How long quitting waits for closed sessions to be ended on their machines.
const LEAVING: Duration = Duration::from_secs(2);

/// Where a terminal of the front end runs.
#[derive(Deserialize)]
pub struct Place {
    #[serde(flatten)]
    pub target: Target,
    /// The session was left running there, rather than being new.
    pub resume: bool,
}

/// The command that reaches the daemon at `target`.
pub fn ssh(target: Target) -> Result<impl Fn() -> Command + Send + 'static, String> {
    // Checked once here, so that dialling again cannot fail.
    ssh_command(Path::new("ssh"), &target, BRIDGE)?;
    Ok(move || ssh_command(Path::new("ssh"), &target, BRIDGE).expect("the target was checked"))
}

/// The ids of the sessions kept at `machine`, for the app to take them up again.
#[tauri::command(async)]
pub fn machine_sessions(destination: String, port: Option<u16>) -> Result<Vec<String>, String> {
    let dial = ssh(Target { destination, port })?;
    let sessions = pulso_daemon::list(dial(), LIST_TIMEOUT)?;
    Ok(sessions.into_iter().map(|session| session.id).collect())
}

/// The remote sessions of this run of the app.
#[derive(Default)]
pub struct Remotes {
    open: HashMap<String, RemoteSession>,
    /// Closed ones may still be on their way to the machine to end theirs.
    closed: Vec<RemoteSession>,
}

impl Remotes {
    pub fn get(&self, id: &str) -> Option<&RemoteSession> {
        self.open.get(id)
    }

    pub fn insert(&mut self, id: &str, session: RemoteSession) {
        self.open.insert(id.to_string(), session);
    }

    /// Returns false when there is no such session.
    pub fn kill(&mut self, id: &str) -> bool {
        let Some(session) = self.open.remove(id) else {
            return false;
        };
        session.kill();
        self.closed
            .retain(|closed| !closed.wait_finished(Duration::ZERO));
        self.closed.push(session);
        true
    }

    /// Lets go of one, leaving it running. Returns false when there is none.
    pub fn detach(&mut self, id: &str) -> bool {
        let session = self.open.remove(id);
        session.inspect(RemoteSession::detach).is_some()
    }

    /// Stops every transport, leaving the sessions running where they are.
    pub fn detach_all(&mut self) {
        let deadline = Instant::now() + LEAVING;
        for closed in &self.closed {
            closed.wait_finished(deadline.saturating_duration_since(Instant::now()));
        }
        let open = self.open.drain().map(|(_, session)| session);
        for session in open.chain(self.closed.drain(..)) {
            session.detach();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ssh_runs_the_daemon_without_prompts_and_with_time_limits() {
        let target = Target {
            destination: "leo@box".into(),
            port: None,
        };
        let command = ssh(target).expect("destination")();
        let arguments: Vec<_> = command
            .get_args()
            .map(|argument| argument.to_string_lossy().into_owned())
            .collect();

        assert_eq!(command.get_program(), "ssh");
        assert_eq!(
            arguments,
            [
                "-T",
                "-o",
                "BatchMode=yes",
                "-o",
                "ConnectTimeout=10",
                "-o",
                "ServerAliveInterval=15",
                "-o",
                "ServerAliveCountMax=3",
                "-o",
                "RemoteCommand=none",
                "--",
                "leo@box",
                ".pulso/bin/pulso-daemon connect",
            ]
        );
    }
}
