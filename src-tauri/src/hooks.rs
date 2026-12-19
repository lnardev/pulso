//! Adds Pulso's hooks to Claude Code's settings, leaving everything else as it was.
use std::fs::{self, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager};

/// Names the file a session reports to; it also marks which hooks are Pulso's.
pub const MARKER: &str = pulso_daemon::AGENT_FILE_VARIABLE;

/// Claude Code event, tool matcher, and the state it means (empty: no longer known).
const EVENTS: [(&str, Option<&str>, &str); 11] = [
    ("SessionStart", None, "idle"),
    ("UserPromptSubmit", None, "working"),
    ("PostToolUse", None, "working"),
    ("PostToolUseFailure", None, "working"),
    ("ElicitationResult", None, "working"),
    ("PermissionRequest", None, "blocked"),
    ("Elicitation", None, "blocked"),
    ("PreToolUse", Some("AskUserQuestion|ExitPlanMode"), "blocked"),
    ("Stop", None, "idle"),
    ("StopFailure", None, "idle"),
    ("SessionEnd", None, ""),
];

type Settings = Map<String, Value>;

/// Writes one word and nothing about the session; silent and successful everywhere.
fn hook_command(state: &str) -> String {
    format!(r#"[ -n "${MARKER}" ] && printf %s '{state}' 2>/dev/null > "${MARKER}"; exit 0"#)
}

fn is_ours(hook: &Value) -> bool {
    hook["command"]
        .as_str()
        .is_some_and(|command| command.contains(MARKER))
}

fn has_ours(settings: &Settings) -> bool {
    settings
        .get("hooks")
        .and_then(Value::as_object)
        .into_iter()
        .flat_map(Map::values)
        .flat_map(|groups| groups.as_array().into_iter().flatten())
        .flat_map(|group| group["hooks"].as_array().into_iter().flatten())
        .any(is_ours)
}

/// `None` when there is no file. Anything that is not shaped like settings is an
/// error, so it is never rewritten.
fn read(path: &Path) -> Result<Option<Settings>, String> {
    let text = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("cannot read {}: {error}", path.display())),
    };
    let invalid = || format!("{} is not valid Claude Code settings", path.display());
    let settings: Settings = serde_json::from_str(&text).map_err(|_| invalid())?;
    let hooks_are_lists = settings.get("hooks").is_none_or(|hooks| {
        hooks
            .as_object()
            .is_some_and(|events| events.values().all(Value::is_array))
    });
    if !hooks_are_lists {
        return Err(invalid());
    }
    Ok(Some(settings))
}

/// Drops Pulso's hooks, plus only the groups and events that this leaves empty.
fn remove_ours(settings: &mut Settings) {
    let Some(events) = settings.get_mut("hooks").and_then(Value::as_object_mut) else {
        return;
    };
    let mut removed = false;
    events.retain(|_, groups| {
        let Some(groups) = groups.as_array_mut() else {
            return true;
        };
        let mut touched = false;
        groups.retain_mut(|group| {
            let Some(hooks) = group.get_mut("hooks").and_then(Value::as_array_mut) else {
                return true;
            };
            let before = hooks.len();
            hooks.retain(|hook| !is_ours(hook));
            touched |= hooks.len() != before;
            hooks.len() == before || !hooks.is_empty()
        });
        removed |= touched;
        !(touched && groups.is_empty())
    });
    if removed && events.is_empty() {
        settings.retain(|key, _| key != "hooks");
    }
}

fn add_ours(settings: &mut Settings) {
    let events = settings.entry("hooks").or_insert_with(|| json!({}));
    for (event, matcher, state) in EVENTS {
        let mut group = json!({ "hooks": [{ "type": "command", "command": hook_command(state) }] });
        if let Some(matcher) = matcher {
            group["matcher"] = json!(matcher);
        }
        if events[event].is_null() {
            events[event] = json!([]);
        }
        if let Some(groups) = events[event].as_array_mut() {
            groups.push(group);
        }
    }
}

fn remove_if_present(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() != ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

/// Writes beside the target, then renames over it.
fn replace(target: &Path, pending: &Path, contents: &[u8]) -> io::Result<()> {
    // A leftover may be read-only, so it is removed rather than reused.
    remove_if_present(pending)?;
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(pending)?;
    file.write_all(contents)?;
    // Applied after writing, because the target's mode may forbid it.
    if let Ok(existing) = fs::metadata(target) {
        file.set_permissions(existing.permissions())?;
    }
    fs::rename(pending, target)
}

/// Replaces the file atomically, keeping its permissions and any link to it.
fn write(path: &Path, settings: &Settings) -> Result<(), String> {
    let target = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let fail = |error: io::Error| format!("cannot write {}: {error}", target.display());
    let text = serde_json::to_string_pretty(settings).map_err(|error| error.to_string())?;
    if let Some(dir) = target.parent() {
        fs::create_dir_all(dir).map_err(fail)?;
    }
    let pending = target.with_extension("json.pulso-tmp");
    replace(&target, &pending, (text + "\n").as_bytes()).map_err(|error| {
        // Best effort: the next attempt removes it anyway.
        let _ = fs::remove_file(&pending);
        fail(error)
    })
}

/// Copies the file as it was before Pulso first touched it.
fn back_up(path: &Path) -> Result<(), String> {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".pulso-backup");
    let copy = path.with_file_name(name);
    // An earlier backup of a read-only file cannot be overwritten in place.
    remove_if_present(&copy)
        .and_then(|()| fs::copy(path, &copy).map(drop))
        .map_err(|error| format!("cannot back up {}: {error}", path.display()))
}

pub fn install(path: &Path) -> Result<(), String> {
    let current = read(path)?;
    let mut next = current.clone().unwrap_or_default();
    remove_ours(&mut next);
    add_ours(&mut next);
    if current.as_ref() == Some(&next) {
        return Ok(());
    }
    if current.as_ref().is_some_and(|settings| !has_ours(settings)) {
        back_up(path)?;
    }
    write(path, &next)
}

pub fn uninstall(path: &Path) -> Result<(), String> {
    match read(path)? {
        Some(mut settings) if has_ours(&settings) => {
            remove_ours(&mut settings);
            write(path, &settings)
        }
        _ => Ok(()),
    }
}

pub fn installed(path: &Path) -> Result<bool, String> {
    Ok(read(path)?.as_ref().is_some_and(has_ours))
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(dir) => PathBuf::from(dir),
        None => app
            .path()
            .home_dir()
            .map_err(|error| error.to_string())?
            .join(".claude"),
    };
    Ok(dir.join("settings.json"))
}

#[tauri::command]
pub fn hooks_installed(app: AppHandle) -> Result<bool, String> {
    installed(&settings_path(&app)?)
}

#[tauri::command]
pub fn hooks_install(app: AppHandle) -> Result<(), String> {
    install(&settings_path(&app)?)
}

#[tauri::command]
pub fn hooks_uninstall(app: AppHandle) -> Result<(), String> {
    uninstall(&settings_path(&app)?)
}

// These rely on Unix programs and permissions.
#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};
    use std::path::PathBuf;
    use std::process::Command;

    /// Another tool's settings, with keys deliberately out of alphabetical order.
    const EXISTING: &str = r#"{"zeta":1,"hooks":{"Stop":[{"hooks":[{"type":"command","command":"orca stop"}]}],"Custom":[],"PreToolUse":[{"matcher":"*","hooks":[{"type":"command","command":"orca pre"}]}]},"alpha":{"b":2,"a":1}}"#;

    fn settings(name: &str, content: Option<&str>) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pulso-hooks-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        let path = dir.join("settings.json");
        if let Some(content) = content {
            fs::write(&path, content).expect("write");
        }
        path
    }

    fn compact(path: &Path) -> String {
        let value: Value = serde_json::from_str(&fs::read_to_string(path).expect("read")).expect("json");
        value.to_string()
    }

    fn commands(path: &Path, event: &str) -> Vec<String> {
        let value: Value = serde_json::from_str(&fs::read_to_string(path).expect("read")).expect("json");
        value["hooks"][event]
            .as_array()
            .into_iter()
            .flatten()
            .flat_map(|group| group["hooks"].as_array().into_iter().flatten())
            .filter_map(|hook| hook["command"].as_str().map(str::to_string))
            .collect()
    }

    #[test]
    fn installing_keeps_what_was_there_and_removing_restores_it() {
        let path = settings("keep", Some(EXISTING));
        install(&path).expect("install");
        assert_eq!(commands(&path, "Stop")[0], "orca stop");
        assert_eq!(commands(&path, "Stop").len(), 2);
        assert!(installed(&path).expect("read"));

        uninstall(&path).expect("uninstall");

        assert_eq!(compact(&path), EXISTING);
        assert!(!installed(&path).expect("read"));
    }

    #[test]
    fn installing_twice_adds_nothing_and_keeps_the_first_backup() {
        let path = settings("twice", Some(EXISTING));
        install(&path).expect("install");
        let once = fs::read_to_string(&path).expect("read");
        install(&path).expect("again");
        assert_eq!(fs::read_to_string(&path).expect("read"), once);
        let backup = path.with_file_name("settings.json.pulso-backup");
        assert_eq!(fs::read_to_string(backup).expect("backup"), EXISTING);
    }

    #[test]
    fn a_missing_file_is_created_only_when_installing() {
        let path = settings("missing", None);
        uninstall(&path).expect("nothing to remove");
        assert!(!path.exists());
        install(&path).expect("install");
        assert_eq!(commands(&path, "PermissionRequest").len(), 1);
    }

    #[test]
    fn a_file_that_is_not_valid_settings_is_left_alone() {
        for content in ["{ nope", "[1]", r#"{"hooks":[]}"#, r#"{"hooks":{"Stop":{}}}"#] {
            let path = settings("invalid", Some(content));
            assert!(install(&path).is_err(), "{content}");
            assert_eq!(fs::read_to_string(&path).expect("read"), content);
        }
    }

    #[test]
    fn a_linked_file_stays_linked_and_keeps_its_permissions() {
        let target = settings("linked", Some(EXISTING));
        fs::set_permissions(&target, fs::Permissions::from_mode(0o600)).expect("chmod");
        let link = target.with_file_name("link.json");
        symlink(&target, &link).expect("symlink");

        install(&link).expect("install");

        assert!(fs::symlink_metadata(&link).expect("meta").is_symlink());
        assert_eq!(fs::metadata(&target).expect("meta").permissions().mode() & 0o777, 0o600);
        assert!(installed(&target).expect("read"));
    }

    fn mode(path: &Path) -> u32 {
        fs::metadata(path).expect("meta").permissions().mode() & 0o777
    }

    #[test]
    fn a_read_only_file_is_updated_and_stays_read_only() {
        let path = settings("read-only", Some(EXISTING));
        fs::set_permissions(&path, fs::Permissions::from_mode(0o400)).expect("chmod");

        install(&path).expect("install");
        uninstall(&path).expect("uninstall");
        install(&path).expect("install again");

        assert_eq!(mode(&path), 0o400);
        assert!(installed(&path).expect("read"));
        assert!(!path.with_file_name("settings.json.pulso-tmp").exists());
    }

    #[test]
    fn read_only_leftovers_of_an_earlier_attempt_do_not_block_installing() {
        let path = settings("leftovers", Some(EXISTING));
        for name in ["settings.json.pulso-tmp", "settings.json.pulso-backup"] {
            let leftover = path.with_file_name(name);
            fs::write(&leftover, "old").expect("write");
            fs::set_permissions(&leftover, fs::Permissions::from_mode(0o400)).expect("chmod");
        }

        install(&path).expect("install");

        let backup = path.with_file_name("settings.json.pulso-backup");
        assert_eq!(fs::read_to_string(backup).expect("backup"), EXISTING);
    }

    #[test]
    fn a_failed_write_leaves_no_temporary_file() {
        let occupied = settings("occupied", Some("{}"));
        let target = occupied.parent().expect("dir").join("taken.json");
        fs::create_dir_all(target.join("child")).expect("dir");

        assert!(write(&target, &Settings::new()).is_err());

        assert!(!target.with_file_name("taken.json.pulso-tmp").exists());
    }

    #[test]
    fn each_hook_writes_one_word_silently_and_does_nothing_outside_pulso() {
        let file = settings("run", None).with_file_name("state");
        for (event, _, state) in EVENTS {
            let inside = Command::new("/bin/sh")
                .args(["-c", &hook_command(state)])
                .env(MARKER, &file)
                .output()
                .expect("run");
            assert!(inside.status.success() && inside.stdout.is_empty() && inside.stderr.is_empty(), "{event}");
            assert_eq!(fs::read_to_string(&file).expect("state"), state, "{event}");

            let outside = Command::new("/bin/sh")
                .args(["-c", &hook_command(state)])
                .env_remove(MARKER)
                .output()
                .expect("run");
            assert!(outside.status.success() && outside.stdout.is_empty() && outside.stderr.is_empty(), "{event}");
        }
    }
}
