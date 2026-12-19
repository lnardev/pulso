//! The other computers: how `ssh` is run to reach them, the names the user's
//! ssh configuration already has, and whether one answers.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use pulso_daemon::build;
use serde::{Deserialize, Serialize};
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Manager, State};

use crate::process::Running;

/// How `ssh` must run: never asking anything, and noticing a dead link.
const OPTIONS: [&str; 5] = [
    "BatchMode=yes",
    "ConnectTimeout=10",
    "ServerAliveInterval=15",
    "ServerAliveCountMax=3",
    // A configured one would replace the command sent here.
    "RemoteCommand=none",
];
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);
const RESOLVE_TIMEOUT: Duration = Duration::from_secs(5);
const INSTALL_TIMEOUT: Duration = Duration::from_secs(120);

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
    crate::process::hide_window(&mut command);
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
    } else if said.contains("Permission denied (") {
        "Pulso never asks for passwords: use a key, loaded in ssh-agent if it has a passphrase."
    } else {
        return said;
    };
    format!("{said}\n{advice}")
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DaemonState {
    Missing,
    /// Another version than the one this app carries.
    Outdated,
    Ready,
}

/// What `ssh` found on a machine it could reach.
#[derive(Debug, Serialize)]
pub struct Probe {
    /// `None` for a system there is no daemon for.
    pub platform: Option<&'static str>,
    pub daemon: DaemonState,
}

/// The scripts run under `sh`, whatever the user's shell there is. Their lines
/// are marked, so that anything a login prints is passed over.
const PROBE: &str = r#"sh -c 'echo "pulso-os $(uname -s) $(uname -m)"; if [ -x .pulso/bin/pulso-daemon ]; then echo "pulso-daemon $(.pulso/bin/pulso-daemon version)"; fi'"#;

/// The binary is replaced only once the whole of it has arrived and runs, and
/// replacing it leaves a running daemon as it is.
const INSTALL: &str = r#"sh -c 'set -e; umask 077; mkdir -p .pulso/bin; chmod 700 .pulso; new=.pulso/bin/pulso-daemon.new.$$; trap "rm -f $new" EXIT; cat > $new; sum=$( { sha256sum $new || shasum -a 256 $new; } 2>/dev/null ); case "$sum" in CHECKSUM*) ;; *) echo "checksum mismatch: the upload was damaged" >&2; exit 1;; esac; chmod 700 $new; [ "$($new version)" = "BUILD" ] || { echo "the daemon in this build of Pulso is another version, or cannot run there" >&2; exit 1; }; mv $new .pulso/bin/pulso-daemon'"#;

const STOP: &str =
    r#"sh -c 'if [ -x .pulso/bin/pulso-daemon ]; then .pulso/bin/pulso-daemon stop; fi'"#;

const UNINSTALL: &str = r#"sh -c 'if [ -x .pulso/bin/pulso-daemon ]; then .pulso/bin/pulso-daemon stop || exit 1; fi; rm -rf -- .pulso'"#;

/// The daemon builds, by what `uname -s` and `uname -m` say.
fn platform(os: &str, arch: &str) -> Option<&'static str> {
    match (os, arch) {
        ("Linux", "x86_64") => Some("linux-x86_64"),
        ("Linux", "aarch64" | "arm64") => Some("linux-aarch64"),
        ("Darwin", "x86_64") => Some("macos-x86_64"),
        ("Darwin", "arm64") => Some("macos-aarch64"),
        _ => None,
    }
}

fn run(
    running: &Running,
    ssh: &Path,
    target: &Target,
    script: &str,
    input: Option<Vec<u8>>,
    timeout: Duration,
) -> Result<String, String> {
    let command = ssh_command(ssh, target, script)?;
    running.run(command, input, timeout).map_err(explain)
}

/// Succeeds when `ssh` gets there without asking anything.
pub fn check(running: &Running, ssh: &Path, target: &Target) -> Result<Probe, String> {
    let said = run(running, ssh, target, PROBE, None, CHECK_TIMEOUT)?;
    let value = |mark: &str| said.lines().find_map(|line| line.strip_prefix(mark));
    let system = value("pulso-os ").ok_or_else(|| format!("unexpected answer: {said}"))?;
    let (os, arch) = system.split_once(' ').unwrap_or((system, ""));
    let daemon = match value("pulso-daemon") {
        None => DaemonState::Missing,
        Some(version) if version.trim() == build() => DaemonState::Ready,
        Some(_) => DaemonState::Outdated,
    };
    Ok(Probe {
        platform: platform(os, arch),
        daemon,
    })
}

/// Prints the SHA-256 of what it reads, in hexadecimal, as its first word.
#[cfg(unix)]
const SHA256: (&str, [&str; 2]) = (
    "sh",
    ["-c", "if command -v sha256sum >/dev/null; then sha256sum; else shasum -a 256; fi"],
);
#[cfg(windows)]
const SHA256: (&str, [&str; 3]) = (
    "powershell.exe",
    [
        "-NoProfile",
        "-Command",
        "$h = [Security.Cryptography.SHA256]::Create(); -join ($h.ComputeHash([Console]::OpenStandardInput()) | ForEach-Object { $_.ToString('x2') })",
    ],
);

fn sha256(running: &Running, bytes: Vec<u8>) -> Result<String, String> {
    let (program, args) = SHA256;
    let mut command = Command::new(program);
    command.args(args);
    let said = running.run(command, Some(bytes), RESOLVE_TIMEOUT)?;
    said.split_whitespace()
        .next()
        .map(str::to_string)
        .ok_or_else(|| "cannot compute a checksum".to_string())
}

pub fn install(
    running: &Running,
    ssh: &Path,
    target: &Target,
    binary: Vec<u8>,
) -> Result<(), String> {
    let script = INSTALL
        .replace("CHECKSUM", &sha256(running, binary.clone())?)
        .replace("BUILD", &build());
    run(running, ssh, target, &script, Some(binary), INSTALL_TIMEOUT).map(drop)
}

/// Ends the sessions there and the daemon, which stays installed.
pub fn stop(running: &Running, ssh: &Path, target: &Target) -> Result<(), String> {
    run(running, ssh, target, STOP, None, CHECK_TIMEOUT).map(drop)
}

/// Ends the sessions there and removes what Pulso put on the machine.
pub fn uninstall(running: &Running, ssh: &Path, target: &Target) -> Result<(), String> {
    run(running, ssh, target, UNINSTALL, None, CHECK_TIMEOUT).map(drop)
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
    let home = std::env::home_dir();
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
            apply(base, &keyword, value, seen, names);
        }
    }
}

fn apply(
    base: &Path,
    keyword: &str,
    value: &str,
    seen: &mut HashSet<PathBuf>,
    names: &mut Vec<String>,
) {
    match keyword {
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
    let Some(home) = std::env::home_dir() else {
        return Vec::new();
    };
    aliases(&home.join(".ssh/config"))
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
) -> Result<Probe, String> {
    let target = Target { destination, port };
    check(&running, Path::new("ssh"), &target)
}

#[tauri::command(async)]
pub fn machine_install(
    app: AppHandle,
    running: State<'_, Running>,
    destination: String,
    port: Option<u16>,
) -> Result<(), String> {
    let target = Target { destination, port };
    let ssh = Path::new("ssh");
    let platform = check(&running, ssh, &target)?
        .platform
        .ok_or("Pulso has no daemon for the system of this machine")?;
    let resource = format!("daemon-bin/{platform}/pulso-daemon");
    let binary = app
        .path()
        .resolve(resource, BaseDirectory::Resource)
        .ok()
        .and_then(|path| fs::read(path).ok())
        .ok_or_else(|| format!("This build of Pulso does not include the daemon for {platform}"))?;
    install(&running, ssh, &target, binary)
}

#[tauri::command(async)]
pub fn machine_uninstall(
    running: State<'_, Running>,
    destination: String,
    port: Option<u16>,
) -> Result<(), String> {
    let target = Target { destination, port };
    uninstall(&running, Path::new("ssh"), &target)
}

#[tauri::command(async)]
pub fn machine_stop(
    running: State<'_, Running>,
    destination: String,
    port: Option<u16>,
) -> Result<(), String> {
    let target = Target { destination, port };
    stop(&running, Path::new("ssh"), &target)
}

// These rely on Unix programs and permissions.
#[cfg(all(test, unix))]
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

    /// Stands for `ssh` to a machine whose home is `dir/home`: the command
    /// runs here, with `before` standing in its way.
    fn machine(dir: &Path, before: &str) -> PathBuf {
        let home = dir.join("home");
        fs::create_dir_all(&home).expect("home");
        let run = "while [ \"$1\" != -- ]; do shift; done; export HOME";
        fake_ssh(
            dir,
            &format!(
                "{run}; HOME='{}'; cd \"$HOME\"; {before} sh -c \"$3\"",
                home.display()
            ),
        )
    }

    /// Stands for a daemon binary that reports `version`.
    fn daemon(version: &str) -> Vec<u8> {
        format!("#!/bin/sh\necho {version}\n").into_bytes()
    }

    fn state(ssh: &Path) -> DaemonState {
        let running = Running::default();
        check(&running, ssh, &target("box", None))
            .expect("probe")
            .daemon
    }

    fn put(ssh: &Path, binary: Vec<u8>) -> Result<(), String> {
        install(&Running::default(), ssh, &target("box", None), binary)
    }

    #[test]
    fn checking_runs_ssh_without_prompts_and_with_a_time_limit() {
        let dir = ssh_dir("check");
        let record = dir.join("arguments");
        let ssh = fake_ssh(
            &dir,
            &format!(
                "echo \"$@\" > '{}'; echo pulso-os Linux x86_64",
                record.display()
            ),
        );

        let found = check(&Running::default(), &ssh, &target("leo@box", Some(2222)));

        assert_eq!(found.expect("reachable").platform, Some("linux-x86_64"));
        let said = fs::read_to_string(&record).expect("arguments");
        assert!(
            said.starts_with(
                "-T -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 \
                 -o ServerAliveCountMax=3 -o RemoteCommand=none -p 2222 -- leo@box "
            ),
            "{said}"
        );
    }

    #[test]
    fn an_installed_daemon_is_found_and_told_apart_by_version() {
        let dir = ssh_dir("probe");
        let ssh = machine(&dir, "");
        assert_eq!(state(&ssh), DaemonState::Missing);

        put(&ssh, daemon(&build())).expect("install");
        assert_eq!(state(&ssh), DaemonState::Ready);

        write(
            &dir,
            "home/.pulso/bin/pulso-daemon",
            "#!/bin/sh\necho 0.0.1 1\n",
        );
        assert_eq!(state(&ssh), DaemonState::Outdated);
    }

    #[test]
    fn a_daemon_of_another_version_is_not_installed() {
        let dir = ssh_dir("stale");
        let ssh = machine(&dir, "");

        let refused = put(&ssh, daemon("0.0.1 1"));

        assert!(refused.expect_err("stale").contains("another version"));
        assert_eq!(state(&ssh), DaemonState::Missing);
    }

    #[test]
    fn a_denied_folder_gets_no_advice_about_keys() {
        let dir = ssh_dir("denied");
        let ssh = fake_ssh(&dir, "echo 'mkdir: .pulso: Permission denied' >&2; exit 1");

        let said = put(&ssh, daemon(&build())).expect_err("denied");

        assert!(!said.contains("ssh-agent"), "{said}");
    }

    #[test]
    fn installing_leaves_one_private_executable() {
        let dir = ssh_dir("install");
        let ssh = machine(&dir, "");

        put(&ssh, daemon(&build())).expect("install");

        let mode = |path: &Path| fs::metadata(path).expect("there").permissions().mode() & 0o777;
        let home = dir.join("home/.pulso");
        assert_eq!(mode(&home), 0o700);
        assert_eq!(mode(&home.join("bin/pulso-daemon")), 0o700);
        let names: Vec<_> = fs::read_dir(home.join("bin"))
            .expect("bin")
            .map(|entry| entry.expect("entry").file_name())
            .collect();
        assert_eq!(names, ["pulso-daemon"]);
    }

    #[test]
    fn a_damaged_or_unrunnable_upload_leaves_what_was_there() {
        let dir = ssh_dir("damaged");
        put(&machine(&dir, ""), daemon(&build())).expect("install");
        let installed = dir.join("home/.pulso/bin/pulso-daemon");

        let cut_short = put(&machine(&dir, "head -c 5 |"), daemon("0.0.1 1"));
        assert!(cut_short.expect_err("cut").contains("checksum"));
        let broken = put(&machine(&dir, ""), b"#!/bin/sh\nexit 126\n".to_vec());
        assert!(broken.is_err());

        assert_eq!(fs::read(&installed).expect("kept"), daemon(&build()));
        let left = fs::read_dir(installed.parent().expect("bin")).expect("bin");
        assert_eq!(left.count(), 1);
    }

    #[test]
    fn a_system_without_a_daemon_to_give_is_named() {
        assert_eq!(platform("Darwin", "arm64"), Some("macos-aarch64"));
        assert_eq!(platform("Darwin", "x86_64"), Some("macos-x86_64"));
        assert_eq!(platform("Linux", "aarch64"), Some("linux-aarch64"));
        assert_eq!(platform("Linux", "armv7l"), None);
        assert_eq!(platform("FreeBSD", "amd64"), None);
    }

    #[test]
    fn stopping_asks_the_daemon_there_to_end_and_leaves_it_installed() {
        let dir = ssh_dir("stop");
        let ssh = machine(&dir, "");
        stop(&Running::default(), &ssh, &target("box", None)).expect("nothing to stop");
        let noting = format!(
            "#!/bin/sh\n[ $1 = version ] && echo '{}' || echo $1 > asked\n",
            build()
        );
        put(&ssh, noting.into_bytes()).expect("install");

        stop(&Running::default(), &ssh, &target("box", None)).expect("stop");

        let asked = fs::read_to_string(dir.join("home/asked")).expect("asked");
        assert_eq!(asked, "stop\n");
        assert_eq!(state(&ssh), DaemonState::Ready);
    }

    #[test]
    fn uninstalling_removes_everything_pulso_put_there() {
        let dir = ssh_dir("uninstall");
        let ssh = machine(&dir, "");
        put(&ssh, daemon(&build())).expect("install");
        write(&dir, "home/keep", "mine");

        uninstall(&Running::default(), &ssh, &target("box", None)).expect("uninstall");

        assert!(!dir.join("home/.pulso").exists());
        assert!(dir.join("home/keep").exists());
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
