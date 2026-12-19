//! Finds, creates and clones the folders that are opened as projects.
use crate::files::entry_name;
use std::fs;
use std::path::{is_separator, Component, Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use serde::Serialize;

use crate::git::git_command;
use crate::process::Running;

const MOST_SUGGESTIONS: usize = 50;
const CLONE_TIMEOUT: Duration = Duration::from_secs(600);
/// Everything that only transfers data. Others, such as `ext::`, run programs.
const CLONE_PROTOCOLS: &str = "file:git:http:https:ssh";

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Folder {
    pub name: String,
    pub path: String,
    /// The path with the home directory written as `~`.
    pub label: String,
}

fn expand(text: &str, home: &Path) -> PathBuf {
    match text.strip_prefix('~') {
        Some("") => home.to_path_buf(),
        Some(rest) if rest.starts_with(is_separator) => home.join(rest.trim_start_matches(is_separator)),
        _ => PathBuf::from(text),
    }
}

fn folder(path: &Path, home: &Path) -> Folder {
    let text = |path: &Path| path.to_string_lossy().into_owned();
    let label = match path.strip_prefix(home) {
        Ok(rest) if rest.as_os_str().is_empty() => "~".to_string(),
        Ok(rest) => format!("~/{}", text(rest)),
        Err(_) => text(path),
    };
    Folder {
        name: path.file_name().map_or_else(|| text(path), |name| text(Path::new(name))),
        path: text(path),
        label,
    }
}

/// The folders inside `dir` whose name passes `wanted`, by name. Hidden ones
/// only when `hidden` is set.
fn children(dir: &Path, hidden: bool, wanted: impl Fn(&str) -> bool) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut found: Vec<(String, PathBuf)> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            let shown = (hidden || !name.starts_with('.')) && wanted(&name);
            (shown && entry.path().is_dir()).then(|| (name, entry.path()))
        })
        .collect();
    found.sort();
    found.into_iter().map(|(_, path)| path).collect()
}

/// The folders that complete what was typed after its last slash.
fn completions(typed: &str, home: &Path) -> Vec<PathBuf> {
    // Split as text: a path would read a final `.` or `..` as something else.
    let (before, prefix) = match typed.rfind(is_separator) {
        // A root keeps its separator: without it `C:` would mean another folder.
        Some(at) if at == 0 || typed[..at].ends_with(':') => (&typed[..=at], &typed[at + 1..]),
        Some(at) => (&typed[..at], &typed[at + 1..]),
        None => (typed, ""),
    };
    let mut dir: PathBuf = expand(before, home).components().collect();
    if !dir.is_absolute() {
        return Vec::new();
    }
    if dir.components().any(|part| part == Component::ParentDir) {
        dir = dir.canonicalize().unwrap_or(dir);
    }
    let wanted = prefix.to_lowercase();
    let mut found = children(&dir, prefix.starts_with('.'), |name| name.starts_with(&wanted));
    // What was typed in full comes first, above what merely begins like it.
    found.sort_by_key(|path| {
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        (name != prefix, name.to_lowercase() != wanted)
    });
    if prefix.is_empty() && dir.is_dir() {
        found.insert(0, dir);
    }
    found
}

/// Folders to open: completions of a typed path, or else those whose name holds
/// `query` next to the known projects, in `~/Projects` and in the home directory.
pub fn suggest(query: &str, roots: &[String], home: &Path) -> Vec<Folder> {
    let typed_path = query.starts_with('~') || query.starts_with(is_separator) || Path::new(query).is_absolute();
    let found = if typed_path {
        completions(query, home)
    } else {
        let needle = query.to_lowercase();
        let usual = [home.join("Projects"), home.to_path_buf()];
        let dirs = roots.iter().map(PathBuf::from).chain(usual);
        dirs.flat_map(|dir| children(&dir, false, |name| name.contains(&needle)))
            .collect()
    };
    let mut unique: Vec<PathBuf> = Vec::new();
    for path in found {
        if unique.len() < MOST_SUGGESTIONS && !unique.contains(&path) {
            unique.push(path);
        }
    }
    unique.iter().map(|path| folder(path, home)).collect()
}

fn existing_parent(parent: &str, home: &Path) -> Result<PathBuf, String> {
    let path = expand(parent.trim(), home);
    if !path.is_absolute() || !path.is_dir() {
        return Err(format!("'{parent}' is not a folder"));
    }
    Ok(path)
}

pub fn create(parent: &str, name: &str, home: &Path) -> Result<String, String> {
    let name = entry_name(name)?;
    let path = existing_parent(parent, home)?.join(name);
    fs::create_dir(&path).map_err(|error| format!("cannot create {name}: {error}"))?;
    Ok(path.to_string_lossy().into_owned())
}

/// The last part of a repository's address, without `.git`.
fn repository_name(url: &str) -> Option<&str> {
    let trimmed = url.trim_end_matches('/');
    let last = trimmed.rsplit(['/', ':']).next()?;
    let name = last.strip_suffix(".git").unwrap_or(last);
    // Cloned as `.git`, a repository would take over the git of its parent folder.
    // Ignoring case, as macOS does with file names.
    let taken = matches!(name, "" | "." | "..") || name.eq_ignore_ascii_case(".git");
    (!taken).then_some(name)
}

fn clone_command(parent: &Path, url: &str, path: &Path) -> Command {
    let mut command = git_command(parent);
    command
        .env("GIT_ALLOW_PROTOCOL", CLONE_PROTOCOLS)
        // Nobody can answer: SSH would stop on the terminal the app was started from.
        .env("SSH_ASKPASS_REQUIRE", "force")
        .env("SSH_ASKPASS", "false")
        .args(["clone", "--quiet", "--", url])
        .arg(path);
    command
}

/// Clones into a new folder of `parent`. It never asks for a password: access
/// to a private repository has to be set up in git beforehand.
pub fn clone(url: &str, parent: &str, home: &Path, running: &Running) -> Result<String, String> {
    let url = url.trim();
    let name = repository_name(url)
        .filter(|_| !url.starts_with('-'))
        .ok_or_else(|| format!("'{url}' is not a repository address"))?;
    let parent = existing_parent(parent, home)?;
    let path = parent.join(name);
    if path.exists() {
        return Err(format!("{} already exists", path.display()));
    }
    running.run(clone_command(&parent, url, &path), None, CLONE_TIMEOUT)?;
    Ok(path.to_string_lossy().into_owned())
}

fn user_home() -> Result<PathBuf, String> {
    std::env::home_dir().ok_or_else(|| "cannot find your home folder".to_string())
}

#[tauri::command(async)]
pub fn project_folders(query: String, roots: Vec<String>) -> Result<Vec<Folder>, String> {
    Ok(suggest(&query, &roots, &user_home()?))
}

#[tauri::command(async)]
pub fn project_create(parent: String, name: String) -> Result<String, String> {
    create(&parent, &name, &user_home()?)
}

/// On its own thread: a clone can take minutes.
#[tauri::command]
pub async fn project_clone(
    running: tauri::State<'_, Running>,
    url: String,
    parent: String,
) -> Result<String, String> {
    let (home, running) = (user_home()?, running.inner().clone());
    tauri::async_runtime::spawn_blocking(move || clone(&url, &parent, &home, &running))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::OsStr;

    /// A fresh directory standing for the user's home.
    fn home(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pulso-project-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        dir.canonicalize().expect("canonical")
    }

    fn folders(home: &Path, names: &[&str]) {
        for name in names {
            fs::create_dir_all(home.join(name)).expect("dirs");
        }
    }

    fn labels(found: &[Folder]) -> Vec<&str> {
        found.iter().map(|folder| folder.label.as_str()).collect()
    }

    /// A repository with one commit, to clone from.
    fn origin(home: &Path) -> PathBuf {
        let dir = home.join("origin");
        fs::create_dir_all(&dir).expect("dirs");
        for args in [
            vec!["init", "-q", "-b", "main"],
            vec!["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "c"],
        ] {
            assert!(git_command(&dir).args(args).status().expect("git").success());
        }
        dir
    }

    #[test]
    fn suggests_folders_near_the_known_projects_then_projects_and_home() {
        let home = home("suggest");
        folders(&home, &["work/api", "work/web", "Projects/tool", "Documents", ".hidden"]);
        fs::write(home.join("work/notes.txt"), "").expect("write");
        let roots = [home.join("work").to_string_lossy().into_owned()];

        let found = suggest("", &roots, &home);

        assert_eq!(labels(&found), ["~/work/api", "~/work/web", "~/Projects/tool", "~/Documents", "~/Projects", "~/work"]);
        assert_eq!(found[0].name, "api");
        assert_eq!(found[0].path, home.join("work/api").to_string_lossy());
        assert_eq!(labels(&suggest("WE", &roots, &home)), ["~/work/web"]);
    }

    #[test]
    fn a_typed_path_is_completed() {
        let home = home("typed");
        folders(&home, &["work/api", "work/app", "work/web", "work/.cache"]);

        assert_eq!(labels(&suggest("~/work/ap", &[], &home)), ["~/work/api", "~/work/app"]);
        assert_eq!(labels(&suggest("~/work/web", &[], &home)), ["~/work/web"]);
        let inside = suggest(&format!("{}/work/", home.display()), &[], &home);
        assert_eq!(labels(&inside), ["~/work", "~/work/api", "~/work/app", "~/work/web"]);
        assert_eq!(labels(&suggest("~/work/.c", &[], &home)), ["~/work/.cache"]);
        assert!(suggest("~/missing/x", &[], &home).is_empty());
    }

    #[test]
    fn a_typed_path_is_read_up_to_its_last_slash() {
        let home = home("typed-edges");
        folders(&home, &["work/web", "work/web-old", "work/.cache"]);

        assert_eq!(labels(&suggest("~/work/WEB", &[], &home)), ["~/work/web", "~/work/web-old"]);
        assert_eq!(labels(&suggest("~/work/.", &[], &home)), ["~/work/.cache"]);
        assert!(suggest("~/work/web/..", &[], &home).is_empty());
        assert_eq!(labels(&suggest("~/work/web/../", &[], &home))[0], "~/work");
        assert_eq!(labels(&suggest("~", &[], &home)), ["~", "~/work"]);
        assert!(suggest("~nobody", &[], &home).is_empty());
    }

    #[test]
    fn creates_a_folder_once() {
        let home = home("create");

        let made = create("~", "new app", &home).expect("create");

        assert_eq!(Path::new(&made), home.join("new app"));
        assert!(Path::new(&made).is_dir());
        assert!(create("~", "new app", &home).is_err());
    }

    #[test]
    fn a_new_folder_stays_inside_the_chosen_one() {
        let home = home("create-outside");
        for name in ["", ".", "..", "a/b", "../x"] {
            assert!(create("~", name, &home).is_err(), "{name:?}");
        }
        assert!(create("relative", "x", &home).is_err());
    }

    #[test]
    fn clones_into_a_folder_named_after_the_repository() {
        let home = home("clone");
        folders(&home, &["into"]);
        let url = format!("{}/", origin(&home).display());

        let made = clone(&url, "~/into", &home, &Running::default()).expect("clone");

        assert_eq!(Path::new(&made), home.join("into/origin"));
        assert!(Path::new(&made).join(".git").is_dir());
        let again = clone(&url, "~/into", &home, &Running::default()).expect_err("it exists");
        assert!(again.contains("already exists"), "{again}");
    }

    #[test]
    fn a_url_is_never_an_option_nor_a_program_to_run() {
        let home = home("clone-hostile");
        let marker = home.join("ran");
        let program = format!("ext::sh -c touch% {}% >&2", marker.display());
        for url in ["", "  ", "--upload-pack=touch x", "-x", program.as_str(), "https://host/..", "/"] {
            assert!(clone(url, "~", &home, &Running::default()).is_err(), "{url:?}");
        }
        assert!(!marker.exists());
    }

    #[test]
    fn the_folder_is_named_after_the_last_part_of_the_url() {
        for (url, name) in [
            ("https://github.com/o/repo.git", Some("repo")),
            ("git@github.com:repo.git", Some("repo")),
            ("ssh://host/a/b/repo/", Some("repo")),
            ("https://host/..", None),
            ("https://host/.GIT", None),
            ("https://host/x/.git.git", None),
            ("git@host:.Git", None),
            ("", None),
        ] {
            assert_eq!(repository_name(url), name, "{url}");
        }
    }

    #[test]
    fn ssh_is_never_left_asking_for_a_password() {
        let command = clone_command(Path::new("/tmp"), "git@host:o/r.git", Path::new("/tmp/r"));
        let set: Vec<(&OsStr, Option<&OsStr>)> = command.get_envs().collect();

        for (name, value) in [("SSH_ASKPASS_REQUIRE", "force"), ("SSH_ASKPASS", "false"), ("GIT_TERMINAL_PROMPT", "0")] {
            assert!(set.contains(&(OsStr::new(name), Some(OsStr::new(value)))), "{name}");
        }
    }
}

#[cfg(all(test, windows))]
mod windows_tests {
    use super::*;

    #[test]
    fn windows_paths_typed_in_full_or_from_home_are_completed() {
        let home = std::env::temp_dir().join(format!("pulso-home-{}", std::process::id()));
        let wanted = home.join("alpha");
        fs::create_dir_all(&wanted).expect("folder");
        let wanted = wanted.to_string_lossy().into_owned();
        let typed = format!(r"{}\al", home.display());

        let found: Vec<Vec<String>> = [typed.as_str(), r"~\al"]
            .iter()
            .map(|query| suggest(query, &[], &home).into_iter().map(|folder| folder.path).collect())
            .collect();
        let _ = fs::remove_dir_all(&home);

        assert_eq!(found, [vec![wanted.clone()], vec![wanted]]);
    }
}
