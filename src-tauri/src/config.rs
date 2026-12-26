use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub path: String,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub unread: bool,
    #[serde(default)]
    pub labels: Vec<String>,
    /// More folders shown beside `path`, such as the other half of a project.
    #[serde(default)]
    pub folders: Vec<String>,
    /// The workspace this one is a worktree of, which it is listed under.
    #[serde(default, rename = "worktreeOf", skip_serializing_if = "Option::is_none")]
    pub worktree_of: Option<String>,
}

/// Another computer, reached over ssh.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Machine {
    pub id: String,
    pub name: String,
    pub destination: String,
    #[serde(default)]
    pub port: Option<u16>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AppConfig {
    pub workspaces: Vec<Workspace>,
    pub ide: Option<String>,
    pub shell: Option<String>,
    /// Kept as written: the interface validates it, so a bad value here never
    /// stops the workspaces from loading.
    pub appearance: Option<serde_json::Value>,
    /// Keyboard and alert choices, kept as written like `appearance`.
    pub preferences: Option<serde_json::Value>,
    pub machines: Vec<Machine>,
}

/// A missing file is a first run; a file that cannot be read is an error, so it
/// is never silently replaced.
pub fn load(path: &Path) -> Result<AppConfig, String> {
    let text = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(AppConfig::default()),
        Err(error) => return Err(format!("cannot read {}: {error}", path.display())),
    };
    serde_json::from_str(&text).map_err(|error| format!("invalid {}: {error}", path.display()))
}

/// Writes beside the target and renames, so a crash never leaves half a file.
pub fn save(path: &Path, config: &AppConfig) -> Result<(), String> {
    let text = serde_json::to_string_pretty(config).map_err(|error| error.to_string())?;
    write_whole(path, &text)
}

fn write_whole(path: &Path, text: &str) -> Result<(), String> {
    let fail = |error: std::io::Error| format!("cannot write {}: {error}", path.display());
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(fail)?;
    }
    let pending = path.with_extension("json.tmp");
    fs::write(&pending, text).map_err(fail)?;
    fs::rename(&pending, path).map_err(fail)
}

/// The to do list, kept as written like `appearance`; `None` before the first one.
/// It has a file of its own, so that a version that knows nothing of it keeps it.
pub fn load_todo(path: &Path) -> Result<Option<serde_json::Value>, String> {
    let text = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("cannot read {}: {error}", path.display())),
    };
    serde_json::from_str(&text).map(Some).map_err(|error| format!("invalid {}: {error}", path.display()))
}

pub fn save_todo(path: &Path, list: &serde_json::Value) -> Result<(), String> {
    let text = serde_json::to_string_pretty(list).map_err(|error| error.to_string())?;
    write_whole(path, &text)
}

pub fn path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join("config.json"))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn config_load(app: AppHandle) -> Result<AppConfig, String> {
    load(&path(&app)?)
}

#[tauri::command]
pub fn config_save(app: AppHandle, config: AppConfig) -> Result<(), String> {
    save(&path(&app)?, &config)
}

#[tauri::command]
pub fn todo_load(app: AppHandle) -> Result<Option<serde_json::Value>, String> {
    load_todo(&path(&app)?.with_file_name("todo.json"))
}

#[tauri::command]
pub fn todo_save(app: AppHandle, list: serde_json::Value) -> Result<(), String> {
    save_todo(&path(&app)?.with_file_name("todo.json"), &list)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pulso-config-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    fn sample() -> AppConfig {
        AppConfig {
            workspaces: vec![Workspace {
                id: "w1".into(),
                name: "api".into(),
                path: "/code/my api".into(),
                archived: true,
                pinned: false,
                unread: false,
                labels: Vec::new(),
                folders: Vec::new(),
                worktree_of: None,
            }],
            ide: Some("zed".into()),
            shell: Some("/bin/zsh".into()),
            appearance: Some(serde_json::json!({ "mode": "light", "fontSize": 15 })),
            preferences: Some(serde_json::json!({ "optionKey": "alt" })),
            machines: vec![Machine {
                id: "m1".into(),
                name: "nas".into(),
                destination: "leo@nas".into(),
                port: Some(2222),
            }],
        }
    }

    #[test]
    fn a_saved_config_is_loaded_back() {
        let path = temp_dir("roundtrip").join("config.json");
        save(&path, &sample()).expect("save");
        assert_eq!(load(&path), Ok(sample()));
    }

    #[test]
    fn pinned_and_unread_are_kept_and_off_in_a_file_that_does_not_say() {
        let path = temp_dir("marks").join("config.json");
        let mut marked = sample();
        marked.workspaces[0].pinned = true;
        marked.workspaces[0].unread = true;
        marked.workspaces[0].labels = vec!["red".into()];
        save(&path, &marked).expect("save");
        assert_eq!(load(&path), Ok(marked));

        fs::write(&path, r#"{"workspaces":[{"id":"w1","name":"api","path":"/a"}]}"#).expect("write");
        let old = load(&path).expect("load");
        assert_eq!((old.workspaces[0].pinned, old.workspaces[0].unread), (false, false));
        assert!(old.workspaces[0].labels.is_empty());
    }

    #[test]
    fn the_extra_folders_of_a_workspace_are_kept_and_none_in_a_file_that_does_not_say() {
        let path = temp_dir("folders").join("config.json");
        let mut config = sample();
        config.workspaces[0].folders = vec!["/code/web".into(), "/code/docs".into()];
        save(&path, &config).expect("save");
        assert_eq!(load(&path), Ok(config));

        fs::write(&path, r#"{"workspaces":[{"id":"w1","name":"api","path":"/a"}]}"#).expect("write");
        assert!(load(&path).expect("load").workspaces[0].folders.is_empty());
    }

    #[test]
    fn the_project_of_a_worktree_is_kept_and_none_in_a_file_that_does_not_say() {
        let path = temp_dir("worktree").join("config.json");
        let mut config = sample();
        config.workspaces[0].worktree_of = Some("w0".into());
        save(&path, &config).expect("save");
        assert!(fs::read_to_string(&path).expect("read").contains(r#""worktreeOf": "w0""#));
        assert_eq!(load(&path), Ok(config));

        fs::write(&path, r#"{"workspaces":[{"id":"w1","name":"api","path":"/a"}]}"#).expect("write");
        assert_eq!(load(&path).expect("load").workspaces[0].worktree_of, None);
    }

    #[test]
    fn a_missing_file_is_an_empty_config() {
        let path = temp_dir("missing").join("config.json");
        assert_eq!(load(&path), Ok(AppConfig::default()));
    }

    #[test]
    fn a_damaged_file_is_reported_and_left_alone() {
        let path = temp_dir("damaged").join("config.json");
        fs::write(&path, "{ nope").expect("write");
        let error = load(&path).unwrap_err();
        assert!(error.contains("config.json"), "{error}");
        assert_eq!(fs::read_to_string(&path).expect("read"), "{ nope");
    }

    #[test]
    fn missing_fields_take_defaults() {
        let path = temp_dir("partial").join("config.json");
        fs::write(&path, r#"{"workspaces":[{"id":"w1","name":"a","path":"/a"}]}"#).expect("write");
        let config = load(&path).expect("load");
        assert!(!config.workspaces[0].archived);
        assert_eq!((config.ide, config.shell), (None, None));
        assert_eq!((config.appearance, config.preferences), (None, None));
        assert!(config.machines.is_empty());
    }

    #[test]
    fn saving_creates_the_directory_and_leaves_only_the_config() {
        let dir = temp_dir("create").join("nested");
        save(&dir.join("config.json"), &sample()).expect("save");
        let names: Vec<_> = fs::read_dir(&dir)
            .expect("read dir")
            .map(|entry| entry.expect("entry").file_name())
            .collect();
        assert_eq!(names, ["config.json"]);
    }

    #[test]
    fn the_todo_list_is_saved_apart_and_loaded_back() {
        let path = temp_dir("todo").join("todo.json");
        assert_eq!(load_todo(&path), Ok(None));
        let list = serde_json::json!({ "now": null, "tasks": [] });
        save_todo(&path, &list).expect("save");
        assert_eq!(load_todo(&path), Ok(Some(list)));
    }

    #[test]
    fn a_damaged_todo_list_is_reported_and_left_as_it_is() {
        let path = temp_dir("todo-damaged").join("todo.json");
        fs::write(&path, "{").expect("write");
        assert!(load_todo(&path).expect_err("damaged").contains("todo.json"));
        assert_eq!(fs::read_to_string(&path).expect("read"), "{");
    }
}
