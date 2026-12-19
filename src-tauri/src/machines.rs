//! The other computers: how `ssh` is run to reach them, the names the user's
//! ssh configuration already has, and whether one answers.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::process::Running;

/// How `ssh` must run: never asking anything, and noticing a dead link.
const OPTIONS: [&str; 4] = [
    "BatchMode=yes",
    "ConnectTimeout=10",
    "ServerAliveInterval=15",
    "ServerAliveCountMax=3",
];
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);
const RESOLVE_TIMEOUT: Duration = Duration::from_secs(5);

/// Where a machine is, as `ssh` takes it.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Target {
    /// A name from the ssh configuration, or `user@host`.
    pub destination: String,
    pub port: Option<u16>,
}

/// `ssh` running `remote_command` there.
pub fn ssh_command(ssh: &Path, target: &Target, remote_command: &str) -> Result<Command, String> {
    let destination = &target.destination;
    let unsafe_character = |c: char| c.is_whitespace() || c.is_control();
    // One starting with a dash would be taken for an option.
    if destination.is_empty()
        || destination.starts_with('-')
        || destination.contains(unsafe_character)
    {
        return Err(format!("invalid destination: {destination:?}"));
    }
    let mut command = Command::new(ssh);
    command.arg("-T");
    for option in OPTIONS {
        command.args(["-o", option]);
    }
    if let Some(port) = target.port {
        command.args(["-p", &port.to_string()]);
    }
    command.args(["--", destination, remote_command]);
    Ok(command)
}

/// What `ssh` said, and what the user can do where that is not obvious.
fn explain(said: String) -> String {
    let advice = if said.contains("Host key verification failed") {
        "Connect to it once from a terminal to check and accept its key."
    } else if said.contains("Permission denied") {
        "Pulso never asks for passwords: use a key, loaded in ssh-agent if it has a passphrase."
    } else {
        return said;
    };
    format!("{said}\n{advice}")
}

/// Succeeds when `ssh` gets there without asking anything.
pub fn check(running: &Running, ssh: &Path, target: &Target) -> Result<(), String> {
    let command = ssh_command(ssh, target, "true")?;
    running
        .run(command, None, CHECK_TIMEOUT)
        .map(drop)
        .map_err(explain)
}

/// A line's keyword, lowercased, and its values.
fn directive(line: &str) -> Option<(String, Vec<&str>)> {
    let line = line.trim();
    if line.starts_with('#') {
        return None;
    }
    let mut words = line
        .split(|c: char| c.is_whitespace() || c == '=')
        .filter(|word| !word.is_empty());
    let keyword = words.next()?.to_ascii_lowercase();
    let values = words
        .take_while(|word| !word.starts_with('#'))
        .map(|word| word.trim_matches('"'))
        .collect();
    Some((keyword, values))
}

/// Whether `name` fits a pattern of `*` and `?`.
fn matches(pattern: &[u8], name: &[u8]) -> bool {
    match pattern.split_first() {
        None => name.is_empty(),
        Some((b'*', rest)) => (0..=name.len()).any(|skip| matches(rest, &name[skip..])),
        Some((&wanted, rest)) => name
            .split_first()
            .is_some_and(|(&got, after)| (wanted == b'?' || wanted == got) && matches(rest, after)),
    }
}

/// The files an `Include` names, taken from the configuration's directory.
/// Wildcards are only followed in the file name.
fn included(base: &Path, value: &str) -> Vec<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let path = match (value.strip_prefix("~/"), home) {
        (Some(rest), Some(home)) => home.join(rest),
        _ => base.join(value),
    };
    let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else {
        return Vec::new();
    };
    let pattern = name.to_string_lossy();
    if !pattern.contains(['*', '?']) {
        return vec![path];
    }
    let Ok(entries) = fs::read_dir(parent) else {
        return Vec::new();
    };
    let mut found: Vec<PathBuf> = entries
        .flatten()
        .filter(|entry| matches(pattern.as_bytes(), entry.file_name().as_encoded_bytes()))
        .map(|entry| entry.path())
        .collect();
    found.sort();
    found
}

fn collect(base: &Path, file: &Path, seen: &mut HashSet<PathBuf>, names: &mut Vec<String>) {
    if !seen.insert(file.to_path_buf()) {
        return;
    }
    // A missing or unreadable file has nothing to offer.
    let Ok(text) = fs::read_to_string(file) else {
        return;
    };
    for (keyword, values) in text.lines().filter_map(directive) {
        for value in values {
            match keyword.as_str() {
                "include" => {
                    for path in included(base, value) {
                        collect(base, &path, seen, names);
                    }
                }
                // Patterns stand for many machines, not for one to add.
                "host" if !value.contains(['*', '?', '!']) && !value.starts_with('-') => {
                    if !names.iter().any(|name| name == value) {
                        names.push(value.to_string());
                    }
                }
                _ => {}
            }
        }
    }
}

/// The host names of an ssh configuration file, in the order written.
pub fn aliases(config: &Path) -> Vec<String> {
    let mut names = Vec::new();
    let base = config.parent().unwrap_or(Path::new("."));
    collect(base, config, &mut HashSet::new(), &mut names);
    names
}

/// `user@host:port` for an alias, as `ssh` itself resolves it.
fn address(running: &Running, ssh: &Path, alias: &str) -> Option<String> {
    let mut command = Command::new(ssh);
    command.args(["-G", "--", alias]);
    let said = running.run(command, None, RESOLVE_TIMEOUT).ok()?;
    let value = |key: &str| {
        said.lines()
            .find_map(|line| line.strip_prefix(key)?.strip_prefix(' '))
    };
    let (user, host, port) = (value("user")?, value("hostname")?, value("port")?);
    let port = if port == "22" {
        String::new()
    } else {
        format!(":{port}")
    };
    Some(format!("{user}@{host}{port}"))
}

#[derive(Debug, Serialize)]
pub struct Alias {
    name: String,
    address: Option<String>,
}

#[tauri::command(async)]
pub fn ssh_aliases(running: State<'_, Running>) -> Vec<Alias> {
    let Some(home) = std::env::var_os("HOME") else {
        return Vec::new();
    };
    aliases(&PathBuf::from(home).join(".ssh/config"))
        .into_iter()
        .map(|name| Alias {
            address: address(&running, Path::new("ssh"), &name),
            name,
        })
        .collect()
}

#[tauri::command(async)]
pub fn machine_check(
    running: State<'_, Running>,
    destination: String,
    port: Option<u16>,
) -> Result<(), String> {
    let target = Target { destination, port };
    check(&running, Path::new("ssh"), &target)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    /// A directory of its own, standing for `~/.ssh`; the real one is never read.
    fn ssh_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pulso-ssh-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    fn write(dir: &Path, name: &str, text: &str) -> PathBuf {
        let path = dir.join(name);
        fs::create_dir_all(path.parent().expect("parent")).expect("dirs");
        fs::write(&path, text).expect("write");
        path
    }

    /// Stands for `ssh`: runs `script` with the same arguments.
    fn fake_ssh(dir: &Path, script: &str) -> PathBuf {
        let path = write(dir, "ssh", &format!("#!/bin/sh\n{script}\n"));
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).expect("chmod");
        path
    }

    fn target(destination: &str, port: Option<u16>) -> Target {
        Target {
            destination: destination.into(),
            port,
        }
    }

    #[test]
    fn aliases_are_the_plain_host_names_included_files_and_all() {
        let dir = ssh_dir("aliases");
        write(&dir, "extra/one", "Host nas\n");
        write(&dir, "extra/two", "host pi # the small one\n");
        let config = write(
            &dir,
            "config",
            "# mine\nInclude extra/*\nHost *\n  User me\nHost web db !old web-?\nHost=box\nHostName nope\nHost web\n",
        );

        assert_eq!(aliases(&config), ["nas", "pi", "web", "db", "box"]);
    }

    #[test]
    fn no_configuration_means_no_aliases_and_a_loop_of_includes_ends() {
        let dir = ssh_dir("loop");
        assert!(aliases(&dir.join("config")).is_empty());

        let config = write(&dir, "config", "Include config\nHost a\n");
        assert_eq!(aliases(&config), ["a"]);
    }

    #[test]
    fn an_alias_is_shown_as_ssh_resolves_it() {
        let dir = ssh_dir("resolve");
        let ssh = fake_ssh(
            &dir,
            "echo user leo; echo hostname 10.0.0.2; echo port 2222",
        );

        assert_eq!(
            address(&Running::default(), &ssh, "nas"),
            Some("leo@10.0.0.2:2222".to_string())
        );
        let failing = fake_ssh(&dir, "exit 255");
        assert_eq!(address(&Running::default(), &failing, "nas"), None);
    }

    #[test]
    fn checking_runs_ssh_without_prompts_and_with_a_time_limit() {
        let dir = ssh_dir("check");
        let record = dir.join("arguments");
        let ssh = fake_ssh(&dir, &format!("echo \"$@\" > '{}'", record.display()));

        check(&Running::default(), &ssh, &target("leo@box", Some(2222))).expect("reachable");

        let said = fs::read_to_string(&record).expect("arguments");
        assert_eq!(
            said.trim(),
            "-T -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 \
             -o ServerAliveCountMax=3 -p 2222 -- leo@box true"
        );
    }

    #[test]
    fn a_refusal_says_what_ssh_said_and_what_to_do_about_it() {
        let dir = ssh_dir("refusal");
        for (said, advice) in [
            ("Host key verification failed.", "once from a terminal"),
            ("leo@box: Permission denied (publickey).", "ssh-agent"),
            (
                "ssh: connect to host box port 22: Connection refused",
                "Connection refused",
            ),
        ] {
            let ssh = fake_ssh(&dir, &format!("echo '{said}' >&2; exit 255"));

            let reason = check(&Running::default(), &ssh, &target("box", None)).expect_err("no");

            assert!(reason.contains(said) && reason.contains(advice), "{reason}");
        }
    }

    #[test]
    fn a_destination_that_could_be_read_as_something_else_is_refused() {
        for destination in ["", "-oProxyCommand=id", "a b", "a\nb"] {
            let refused = ssh_command(Path::new("ssh"), &target(destination, None), "true");
            assert!(refused.is_err(), "{destination:?}");
        }
    }
}
