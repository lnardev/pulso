use std::ffi::OsStr;
use std::path::Path;
use std::process::{Command, Stdio};

use tauri::State;

use crate::pty::PtyManager;

const EDITORS: [&str; 3] = ["code", "cursor", "zed"];
#[cfg(unix)]
/// The shell's exit status for a command it cannot find.
const NOT_FOUND: i32 = 127;
#[cfg(target_os = "macos")]
pub(crate) const SYSTEM_OPENER: &str = "/usr/bin/open";
#[cfg(all(unix, not(target_os = "macos")))]
pub(crate) const SYSTEM_OPENER: &str = "/usr/bin/xdg-open";
#[cfg(windows)]
pub(crate) const SYSTEM_OPENER: &str = "explorer.exe";
#[cfg(unix)]
/// Values travel as environment variables, so nothing is spliced into the script.
const LAUNCH: &str = r#"command -v "$PULSO_IDE" >/dev/null || exit 127; exec "$PULSO_IDE" "$PULSO_IDE_PATH""#;

/// Editors install a `.cmd` or `.exe` on the PATH, which the app inherits.
#[cfg(windows)]
fn launch(_shell: &str, program: &str, path: &Path) -> Result<(), String> {
    let search_path = std::env::var_os("PATH").unwrap_or_default();
    let found = std::env::split_paths(&search_path)
        .filter(|folder| folder.is_absolute())
        .flat_map(|folder| ["cmd", "exe"].map(|kind| folder.join(format!("{program}.{kind}"))))
        .find(|found| found.is_file())
        .ok_or_else(|| format!("{program} is not installed or not on your PATH"))?;
    let mut command = Command::new(found);
    crate::process::hide_window(&mut command);
    command
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(drop)
        .map_err(|error| format!("cannot run {program}: {error}"))
}

/// Runs through a login shell, which knows the user's PATH.
#[cfg(unix)]
fn launch(shell: &str, program: &str, path: &Path) -> Result<(), String> {
    // No pipes: an editor that stays running would otherwise keep them open.
    let status = Command::new(shell)
        .args(["-l", "-c", LAUNCH])
        .env("PULSO_IDE", program)
        .env("PULSO_IDE_PATH", path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|error| format!("cannot run {shell}: {error}"))?;
    match status.code() {
        Some(0) => Ok(()),
        Some(NOT_FOUND) => Err(format!("{program} is not installed or not on your PATH")),
        _ => Err(format!("{program} failed: {status}")),
    }
}

/// Opens a folder or a single file.
pub fn open(shell: &str, ide: &str, path: &Path) -> Result<(), String> {
    if !EDITORS.contains(&ide) {
        return Err(format!("unsupported editor: {ide}"));
    }
    if !path.exists() {
        return Err(format!("path does not exist: {}", path.display()));
    }
    launch(shell, ide, path)
}

/// Hands a folder or an address to the system's opener and waits for its answer.
pub(crate) fn hand_to_system(opener: &Path, target: &OsStr) -> Result<(), String> {
    let status = Command::new(opener)
        .arg(target)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|error| format!("cannot run {}: {error}", opener.display()))?;
    // Explorer ends with 1 even when it opened what it was given.
    if cfg!(unix) && !status.success() {
        return Err(format!("{} failed: {status}", opener.display()));
    }
    Ok(())
}

/// Whether macOS would start this folder instead of showing it, by its own name
/// or by that of where it leads.
fn is_application(folder: &Path) -> bool {
    let named = |path: &Path| path.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("app"));
    named(folder) || folder.canonicalize().is_ok_and(|real| named(&real))
}

/// Shows a folder in the system's file manager.
fn reveal(program: &Path, folder: &Path) -> Result<(), String> {
    // Only an absolute folder: opening a file could start a program.
    if !folder.is_absolute() || !folder.is_dir() || is_application(folder) {
        return Err(format!("not a folder: {}", folder.display()));
    }
    hand_to_system(program, folder.as_os_str())
}

#[tauri::command(async)]
pub fn open_in_file_manager(path: String) -> Result<(), String> {
    reveal(Path::new(SYSTEM_OPENER), Path::new(&path))
}

#[tauri::command(async)]
pub fn open_in_ide(
    manager: State<'_, PtyManager>,
    path: String,
    ide: String,
) -> Result<(), String> {
    open(manager.default_shell(), &ide, Path::new(&path))
}

// These rely on Unix programs and permissions.
#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pulso-ide-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    #[test]
    fn the_folder_reaches_the_program_unchanged() {
        let dir = temp_dir("launch");
        let program = dir.join("fake-ide");
        let received = dir.join("received");
        let script = format!("#!/bin/sh\nprintf %s \"$1\" > '{}'\n", received.display());
        fs::write(&program, script).expect("write");
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).expect("chmod");
        let folder = dir.join(r#"my "api" $(touch pwned) folder"#);
        fs::create_dir(&folder).expect("folder");

        launch("/bin/sh", program.to_str().expect("utf-8"), &folder).expect("launch");

        assert_eq!(fs::read_to_string(&received).ok().as_deref(), folder.to_str());
    }

    #[test]
    fn a_program_that_is_not_installed_is_named_in_the_error() {
        let error = launch("/bin/sh", "pulso-no-such-ide", &temp_dir("absent")).unwrap_err();
        assert!(error.contains("pulso-no-such-ide is not installed"), "{error}");
    }

    #[test]
    fn a_file_can_be_opened_but_not_a_missing_path() {
        let dir = temp_dir("file");
        let file = dir.join("main.rs");
        fs::write(&file, "x").expect("write");
        // `true` as the shell accepts the launch without starting a real editor.
        open("/usr/bin/true", "zed", &file).expect("open a file");

        let error = open("/usr/bin/true", "zed", &dir.join("gone")).unwrap_err();
        assert!(error.starts_with("path does not exist"), "{error}");
    }

    #[test]
    fn only_known_editors_can_be_opened() {
        let error = open("/bin/sh", "rm", &temp_dir("unknown")).unwrap_err();
        assert_eq!(error, "unsupported editor: rm");
    }

    #[test]
    fn a_folder_reaches_the_file_manager_and_nothing_else_does() {
        let dir = temp_dir("reveal");
        let program = dir.join("fake-open");
        let received = dir.join("received");
        let script = format!("#!/bin/sh\nprintf %s \"$1\" > '{}'\n", received.display());
        fs::write(&program, script).expect("write");
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).expect("chmod");
        let file = dir.join("main.rs");
        fs::write(&file, "x").expect("write");

        // macOS would start these instead of showing them, whatever leads there.
        let bundle = dir.join("Tool.app");
        let shouting = dir.join("Other.APP");
        let link = dir.join("innocent");
        fs::create_dir(&bundle).expect("bundle");
        fs::create_dir(&shouting).expect("bundle");
        std::os::unix::fs::symlink(&bundle, &link).expect("link");

        for wrong in [&file, &bundle, &shouting, &link, &dir.join("gone"), Path::new("relative")] {
            let error = reveal(&program, wrong).unwrap_err();
            assert!(error.starts_with("not a folder"), "{error}");
        }
        assert!(!received.exists());

        reveal(&program, &dir).expect("open the folder");
        assert_eq!(fs::read_to_string(&received).ok().as_deref(), dir.to_str());
        assert!(reveal(Path::new("/usr/bin/false"), &dir).is_err());
    }
}
