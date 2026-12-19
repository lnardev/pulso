//! Terminals on other machines: the SSH command and the handles to them.

use std::collections::HashMap;
use std::process::Command;

use pulso_daemon::RemoteSession;

/// How `ssh` must run: never asking anything, and noticing a dead link.
const OPTIONS: [&str; 4] = [
    "BatchMode=yes",
    "ConnectTimeout=10",
    "ServerAliveInterval=15",
    "ServerAliveCountMax=3",
];
/// Relative to the home directory, where `ssh` runs commands.
const BRIDGE: &str = ".pulso/bin/pulso-daemon connect";

/// The command that reaches the daemon at `destination`.
pub fn ssh(destination: &str) -> Result<impl Fn() -> Command + Send + 'static, String> {
    let unsafe_character = |c: char| c.is_whitespace() || c.is_control();
    // One starting with a dash would be taken for an option.
    if destination.is_empty()
        || destination.starts_with('-')
        || destination.contains(unsafe_character)
    {
        return Err(format!("invalid destination: {destination:?}"));
    }
    let destination = destination.to_string();
    Ok(move || {
        let mut command = Command::new("ssh");
        command.arg("-T");
        for option in OPTIONS {
            command.args(["-o", option]);
        }
        command.args(["--", &destination, BRIDGE]);
        command
    })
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
        let command = ssh("leo@box").expect("destination")();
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
                "--",
                "leo@box",
                ".pulso/bin/pulso-daemon connect",
            ]
        );
    }

    #[test]
    fn a_destination_that_could_be_read_as_something_else_is_refused() {
        for destination in ["", "-oProxyCommand=id", "a b", "a\nb"] {
            assert!(ssh(destination).is_err(), "{destination:?}");
        }
    }
}
