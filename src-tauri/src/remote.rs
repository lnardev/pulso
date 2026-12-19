//! Terminals on other machines: how to reach their daemon and the handles to them.

use std::collections::HashMap;
use std::path::Path;
use std::process::Command;

use pulso_daemon::RemoteSession;

use crate::machines::{ssh_command, Target};

/// Relative to the home directory, where `ssh` runs commands.
const BRIDGE: &str = ".pulso/bin/pulso-daemon connect";

/// The command that reaches the daemon at `target`.
pub fn ssh(target: Target) -> Result<impl Fn() -> Command + Send + 'static, String> {
    // Checked once here, so that dialling again cannot fail.
    ssh_command(Path::new("ssh"), &target, BRIDGE)?;
    Ok(move || ssh_command(Path::new("ssh"), &target, BRIDGE).expect("the target was checked"))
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
        self.closed.push(session);
        true
    }

    /// Stops every transport, leaving the sessions running where they are.
    pub fn detach_all(&mut self) {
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
