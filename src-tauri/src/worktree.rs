//! Worktrees: more folders of one repository, each on its own branch. Everything
//! known about `git worktree` stays here.

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::State;

use crate::git::{check_branch_name, text};
use crate::git_actions::{act, Repo};
use crate::process::Running;
use crate::pty::PtyManager;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Worktree {
    pub path: String,
    /// `None` on a detached head.
    pub branch: Option<String>,
    /// The short hash of what is checked out.
    pub commit: String,
    pub main: bool,
    /// Git has it registered and its folder is gone.
    pub missing: bool,
}

/// A new worktree and what git complained about while making it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Created {
    /// The folder to open.
    pub path: String,
    pub warning: Option<String>,
}

/// One record of `git worktree list --porcelain`; a bare repository has no
/// files to open and is left out.
fn entry(fields: &[&str], main: bool) -> Option<Worktree> {
    let value = |key: &str| fields.iter().find_map(|field| field.strip_prefix(key));
    let path = value("worktree ")?;
    if fields.contains(&"bare") {
        return None;
    }
    Some(Worktree {
        path: path.to_string(),
        branch: value("branch refs/heads/").map(str::to_string),
        commit: value("HEAD ").unwrap_or_default().chars().take(7).collect(),
        main,
        missing: value("prunable").is_some() || !Path::new(path).is_dir(),
    })
}

/// The folder of the main checkout. Git reports its git folder instead for a
/// submodule or a separate git folder, so it is asked from a place that knows.
fn main_root(cwd: &Path, reported: &str) -> Option<String> {
    let said = text(cwd, &["rev-parse", "--absolute-git-dir", "--git-common-dir"]).ok()?;
    let (git_dir, common) = said.trim_end().split_once('\n')?;
    let linked = cwd.join(common).canonicalize().ok()? != Path::new(git_dir).canonicalize().ok()?;
    let from = if linked { Path::new(reported) } else { cwd };
    let root = text(from, &["rev-parse", "--show-toplevel"]).ok()?;
    Some(root.trim_end_matches('\n').to_string())
}

/// The main checkout first, then every linked one, whoever created it.
pub fn list(cwd: &Path) -> Result<Vec<Worktree>, String> {
    // Without `-z`, which needs git 2.36; records are separated by a blank line.
    let said = text(cwd, &["worktree", "list", "--porcelain"])?;
    let fields: Vec<&str> = said.lines().collect();
    let mut found: Vec<Worktree> = fields
        .split(|field| field.is_empty())
        .filter(|record| !record.is_empty())
        .enumerate()
        .filter_map(|(index, record)| entry(record, index == 0))
        .collect();
    if let Some(main) = found.iter().position(|entry| entry.main) {
        match main_root(cwd, &found[main].path) {
            Some(root) => {
                found[main].missing = !Path::new(&root).is_dir();
                found[main].path = root;
            }
            None => {
                found.remove(main);
            }
        }
    }
    Ok(found)
}

/// The branch as a folder name.
fn folder_name(branch: &str) -> String {
    branch
        .chars()
        .map(|letter| if letter.is_alphanumeric() || "._-".contains(letter) { letter } else { '-' })
        .collect()
}

/// A folder for the branch beside the main checkout that nothing holds yet.
fn free_folder(main: &Path, branch: &str, taken: &[Worktree]) -> Result<PathBuf, String> {
    let mut beside = main.file_name().ok_or("the repository has no folder name")?.to_os_string();
    beside.push(".worktrees");
    let beside = main.with_file_name(beside);
    let name = folder_name(branch);
    let held = |folder: &Path| folder.exists() || taken.iter().any(|entry| Path::new(&entry.path) == folder);
    let mut folder = beside.join(&name);
    let mut number = 1;
    while held(&folder) {
        number += 1;
        folder = beside.join(format!("{name}-{number}"));
    }
    Ok(folder)
}

/// Runs `git worktree add`. A failing hook leaves the worktree made, and then
/// the failure is a warning about it rather than a refusal.
fn add(repo: &Repo, folder: &Path, branch: &str, commit: &str) -> Result<Option<String>, String> {
    let target = folder.to_str().ok_or("the folder name is not valid text")?;
    let Err(failure) = repo.local(&["worktree", "add", "--no-track", "-b", branch, target, commit], None) else {
        return Ok(None);
    };
    let made = list(repo.opened())?
        .iter()
        .any(|entry| Path::new(&entry.path) == folder && entry.branch.as_deref() == Some(branch));
    if made { Ok(Some(failure)) } else { Err(failure) }
}

/// Creates `branch` from `base` in a worktree of its own. The folder to open is
/// the same subfolder as the one asked from, when the base has it.
pub fn create(repo: &Repo, branch: &str, base: &str) -> Result<Created, String> {
    let cwd = repo.opened();
    check_branch_name(cwd, branch)?;
    let commit = text(cwd, &["rev-parse", "--verify", "--end-of-options", &format!("{base}^{{commit}}")])?;
    let trees = list(cwd)?;
    let main = trees.iter().find(|entry| entry.main).ok_or("cannot find the main checkout of this repository to work beside")?;
    let folder = free_folder(Path::new(&main.path), branch, &trees)?;
    let prefix = text(cwd, &["rev-parse", "--show-prefix"])?;
    let warning = add(repo, &folder, branch, commit.trim_end())?;
    let inside = folder.join(prefix.trim_end_matches(['\n', '/']));
    let opened = if inside.is_dir() { inside } else { folder.clone() };
    // Joining an empty prefix would leave a trailing separator.
    let opened: PathBuf = opened.components().collect();
    Ok(Created { path: opened.to_string_lossy().into_owned(), warning })
}

#[tauri::command(async)]
pub fn worktree_list(cwd: String) -> Result<Vec<Worktree>, String> {
    list(Path::new(&cwd))
}

/// Checking out runs hooks, so it goes the way of the other git actions.
#[tauri::command]
pub async fn worktree_create(
    running: State<'_, Running>,
    manager: State<'_, PtyManager>,
    cwd: String,
    branch: String,
    base: String,
) -> Result<Created, String> {
    act(running, manager, cwd, move |repo| create(repo, &branch, &base)).await
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::git::tests::{commit_all, committed, empty_dir, init, run, write};

    fn repo(dir: &Path) -> Repo {
        Repo::open(dir, Running::default()).expect("a repository")
    }

    /// The folder where the worktrees of `dir` are put.
    fn beside(dir: &Path) -> PathBuf {
        let mut name = dir.file_name().expect("a name").to_os_string();
        name.push(".worktrees");
        let beside = dir.with_file_name(name);
        let _ = std::fs::remove_dir_all(&beside);
        beside
    }

    fn head(dir: &str) -> String {
        text(Path::new(dir), &["symbolic-ref", "--short", "HEAD"]).expect("head").trim_end().to_string()
    }

    #[test]
    fn a_new_branch_gets_its_own_folder_beside_the_repository() {
        let dir = committed("wt-create");
        let beside = beside(&dir);

        let folder = create(&repo(&dir), "feature/log in", "main");
        assert!(folder.is_err(), "a space is not allowed in a branch");

        let folder = create(&repo(&dir), "feature/login", "main").expect("create").path;
        assert_eq!(Path::new(&folder), beside.join("feature-login"));
        assert_eq!(head(&folder), "feature/login");
    }

    #[test]
    fn odd_characters_become_dashes_and_a_folder_already_there_gets_a_number() {
        let dir = committed("wt-names");
        let beside = beside(&dir);

        let first = create(&repo(&dir), "feature/año$1", "main").expect("create").path;
        assert_eq!(Path::new(&first), beside.join("feature-año-1"));
        let second = create(&repo(&dir), "feature-año-1", "main").expect("create").path;
        assert_eq!(Path::new(&second), beside.join("feature-año-1-2"));
    }

    #[test]
    fn a_new_worktree_of_a_worktree_hangs_from_the_main_repository() {
        let dir = committed("wt-nested");
        let beside = beside(&dir);
        let first = create(&repo(&dir), "one", "main").expect("create").path;

        let second = create(&repo(Path::new(&first)), "two", "one").expect("create").path;

        assert_eq!(Path::new(&second), beside.join("two"));
    }

    #[test]
    fn a_subfolder_is_opened_in_the_worktree_when_the_base_has_it() {
        let dir = committed("wt-subfolder");
        let beside = beside(&dir);
        run(&dir, &["branch", "old"]);
        write(&dir, "app/main", "main\n");
        commit_all(&dir);

        let with = create(&repo(&dir.join("app")), "new", "main").expect("create").path;
        assert_eq!(Path::new(&with), beside.join("new/app"));
        let without = create(&repo(&dir.join("app")), "older", "old").expect("create").path;
        assert_eq!(Path::new(&without), beside.join("older"));
    }

    #[test]
    fn an_existing_branch_or_an_option_for_a_base_leaves_no_folder() {
        let dir = committed("wt-refused");
        let beside = beside(&dir);
        run(&dir, &["branch", "taken"]);

        let error = create(&repo(&dir), "taken", "main").expect_err("exists");
        assert!(error.contains("taken"), "{error}");
        create(&repo(&dir), "fresh", "--detach").expect_err("not a revision");
        create(&repo(&dir), "--force", "main").expect_err("not a branch name");
        assert!(!beside.join("taken").exists() && !beside.join("fresh").exists());
    }

    #[test]
    fn every_worktree_is_listed_with_its_branch_or_commit() {
        let dir = committed("wt-list");
        let beside = beside(&dir);
        let spaced = empty_dir("wt-list other café").join("by hand");
        run(&dir, &["worktree", "add", "-q", "--detach", spaced.to_str().expect("utf-8")]);
        create(&repo(&dir), "gone", "main").expect("create").path;
        std::fs::remove_dir_all(beside.join("gone")).expect("remove");

        let found = list(&dir).expect("list");

        let short = text(&dir, &["rev-parse", "--short=7", "HEAD"]).expect("head").trim_end().to_string();
        let one = |path: PathBuf, branch: Option<&str>, commit: &str, main: bool, missing: bool| Worktree {
            path: path.to_str().expect("utf-8").to_string(),
            branch: branch.map(str::to_string),
            commit: commit.to_string(),
            main,
            missing,
        };
        assert_eq!(
            found,
            [
                one(dir.clone(), Some("main"), &short, true, false),
                one(spaced, None, &short, false, false),
                one(beside.join("gone"), Some("gone"), &short, false, true),
            ]
        );
    }

    fn root(found: &[Worktree]) -> Option<&Path> {
        found.iter().find(|entry| entry.main).map(|entry| Path::new(&entry.path))
    }

    #[test]
    fn a_submodule_keeps_its_worktrees_beside_its_folder_not_inside_git() {
        let library = committed("wt-sub-library");
        let dir = committed("wt-sub-app");
        let source = library.to_str().expect("utf-8");
        run(&dir, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", source, "lib"]);
        let lib = dir.join("lib");
        let beside = beside(&lib);

        let made = create(&repo(&lib), "fix", "main").expect("create").path;

        assert_eq!(Path::new(&made), beside.join("fix"));
        assert_eq!(root(&list(&lib).expect("list")), Some(lib.as_path()));
        assert_eq!(root(&list(Path::new(&made)).expect("list")), Some(lib.as_path()));
    }

    #[test]
    fn with_the_git_folder_elsewhere_the_main_checkout_is_never_that_folder() {
        let dir = empty_dir("wt-separate");
        let store = empty_dir("wt-separate-store").join("store.git");
        run(&dir, &["init", "-q", "-b", "main", "--separate-git-dir", store.to_str().expect("utf-8")]);
        run(&dir, &["config", "user.name", "Test"]);
        run(&dir, &["config", "user.email", "test@example.com"]);
        write(&dir, "a", "a\n");
        commit_all(&dir);
        let beside = beside(&dir);

        let made = create(&repo(&dir), "fix", "main").expect("create").path;

        assert_eq!(Path::new(&made), beside.join("fix"));
        assert_eq!(root(&list(&dir).expect("list")), Some(dir.as_path()));
        // Git does not record where the main checkout is, so none is offered from here.
        assert_eq!(root(&list(Path::new(&made)).expect("list")), None);
        let error = create(&repo(Path::new(&made)), "more", "main").expect_err("unknown main");
        assert!(error.contains("main checkout"), "{error}");
    }

    #[test]
    fn a_worktree_left_by_a_failing_hook_is_answered_with_the_failure() {
        use std::os::unix::fs::PermissionsExt;
        let dir = committed("wt-hook");
        let beside = beside(&dir);
        write(&dir, ".git/hooks/post-checkout", "#!/bin/sh\necho hook broke >&2\nexit 1\n");
        std::fs::set_permissions(dir.join(".git/hooks/post-checkout"), std::fs::Permissions::from_mode(0o755)).expect("chmod");

        let made = create(&repo(&dir), "fix", "main").expect("created");

        assert_eq!(Path::new(&made.path), beside.join("fix"));
        assert!(made.warning.is_some_and(|warning| warning.contains("hook broke")));
    }

    #[test]
    fn a_folder_outside_a_repository_and_one_without_commits_have_no_worktree_to_make() {
        let outside = empty_dir("wt-outside");
        list(&outside).expect_err("not a repository");
        let unborn = init("wt-unborn");
        let _beside = beside(&unborn);
        create(&repo(&unborn), "first", "main").expect_err("no commits");
    }
}
