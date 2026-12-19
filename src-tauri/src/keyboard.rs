//! The keyboard layout in use, which decides what the Option key does by default.
use std::process::{Command, Stdio};

/// What `command` prints, when it succeeds and prints something.
fn read(mut command: Command) -> Option<String> {
    let output = command.stdin(Stdio::null()).output().ok()?;
    let text = String::from_utf8(output.stdout).ok()?.trim().to_string();
    (output.status.success() && !text.is_empty()).then_some(text)
}

/// The macOS input source, such as `com.apple.keylayout.US`.
#[tauri::command(async)]
pub fn keyboard_layout() -> Option<String> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let mut command = Command::new("/usr/bin/defaults");
    command.args(["read", "com.apple.HIToolbox", "AppleCurrentKeyboardLayoutInputSourceID"]);
    read(command)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn said(program: &str, args: &[&str]) -> Option<String> {
        let mut command = Command::new(program);
        command.args(args);
        read(command)
    }

    #[test]
    fn takes_what_a_successful_command_says() {
        assert_eq!(said("echo", &["com.apple.keylayout.US"]).as_deref(), Some("com.apple.keylayout.US"));
    }

    #[test]
    fn is_unknown_when_the_command_fails_says_nothing_or_is_missing() {
        assert_eq!(said("false", &[]), None);
        assert_eq!(said("true", &[]), None);
        assert_eq!(said("/no/such/program", &[]), None);
    }
}
