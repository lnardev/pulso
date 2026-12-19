use std::path::Path;
use std::process::{Command, Stdio};

use tauri::State;

use crate::pty::PtyManager;

const EDITORS: [&str; 3] = ["code", "cursor", "zed"];
/// The shell's exit status for a command it cannot find.
const NOT_FOUND: i32 = 127;
#[cfg(target_os = "macos")]
const FILE_MANAGER: &str = "/usr/bin/open";
#[cfg(not(target_os = "macos"))]
const FILE_MANAGER: &str = "/usr/bin/xdg-open";
/// Values travel as environment variables, so nothing is spliced into the script.
const LAUNCH: &str = r#"command -v "$PULSO_IDE" >/dev/null || exit 127; exec "$PULSO_IDE" "$PULSO_IDE_PATH""#;

/// Runs through a login shell, which knows the user's PATH.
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

/// Shows a folder in the system's file manager.
fn reveal(program: &Path, folder: &Path) -> Result<(), String> {
    // Only an absolute folder: opening a file could start a program.
    let bundle = folder.extension().is_some_and(|extension| extension == "app");
    if !folder.is_absolute() || !folder.is_dir() || bundle {
        return Err(format!("not a folder: {}", folder.display()));
    }
    let status = Command::new(program)
        .arg(folder)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|error| format!("cannot run {}: {error}", program.display()))?;
    if !status.success() {
        return Err(format!("{} failed: {status}", program.display()));
    }
    Ok(())
}

#[tauri::command(async)]
pub fn open_in_file_manager(path: String) -> Result<(), String> {
    reveal(Path::new(FILE_MANAGER), Path::new(&path))
}

#[tauri::command(async)]
pub fn open_in_ide(
    manager: State<'_, PtyManager>,
    path: String,
    ide: String,
) -> Result<(), String> {
    open(manager.default_shell(), &ide, Path::new(&path))
}

#[cfg(test)]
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

        // macOS would start this one instead of showing it.
        let bundle = dir.join("Tool.app");
        fs::create_dir(&bundle).expect("bundle");

        for wrong in [&file, &bundle, &dir.join("gone"), Path::new("relative")] {
            let error = reveal(&program, wrong).unwrap_err();
            assert!(error.starts_with("not a folder"), "{error}");
        }
        assert!(!received.exists());

        reveal(&program, &dir).expect("open the folder");
        assert_eq!(fs::read_to_string(&received).ok().as_deref(), dir.to_str());
        assert!(reveal(Path::new("/usr/bin/false"), &dir).is_err());
    }
}
