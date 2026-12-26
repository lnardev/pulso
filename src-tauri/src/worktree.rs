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
    /// Why `git worktree lock` keeps it, empty when no reason was given.
    pub locked: Option<String>,
    /// Pruning would forget it.
    pub prunable: bool,
}

/// What removing a linked worktree would take with it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Leftovers {
    /// The folder that would be deleted.
    pub root: String,
    pub branch: Option<String>,
    /// Modified and untracked paths, which only a forced removal deletes.
    pub changes: Vec<String>,
    /// Deleted by git without a word, a whole ignored folder as one entry.
    pub ignored: Vec<String>,
    /// Why it cannot be removed at all.
    pub refusal: Option<String>,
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
        locked: fields.iter().find_map(|field| field.strip_prefix("locked")).map(|reason| reason.trim_start().to_string()),
        prunable: value("prunable").is_some(),
    })
}

/// The git folder of `cwd` and the one of its repository, which differ only in
/// a linked worktree.
fn git_folders(cwd: &Path) -> Option<(PathBuf, PathBuf)> {
    let said = text(cwd, &["rev-parse", "--absolute-git-dir", "--git-common-dir"]).ok()?;
    let (git_dir, common) = said.trim_end().split_once('\n')?;
    Some((Path::new(git_dir).canonicalize().ok()?, cwd.join(common).canonicalize().ok()?))
}

/// Whether `cwd` is inside a linked worktree rather than a main checkout.
pub fn is_linked(cwd: &Path) -> Result<bool, String> {
    Ok(cwd.is_dir() && git_folders(cwd).is_some_and(|(own, common)| own != common))
}

/// `None` when the folder is gone, which git cannot be asked about.
fn linked_if_there(cwd: &Path) -> Result<Option<bool>, String> {
    cwd.is_dir().then(|| is_linked(cwd)).transpose()
}

/// The folder of the main checkout. Git reports its git folder instead for a
/// submodule or a separate git folder, so it is asked from a place that knows.
fn main_root(cwd: &Path, reported: &str) -> Option<String> {
    let (own, common) = git_folders(cwd)?;
    let linked = own != common;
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

/// What a git folder holds while something is half done, such as the changes a
/// rebase put aside.
const OPERATIONS: [&str; 8] = ["rebase-merge", "rebase-apply", "sequencer", "MERGE_HEAD", "MERGE_AUTOSTASH", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG"];

fn under_way(git_dir: &Path) -> bool {
    OPERATIONS.iter().any(|name| git_dir.join(name).exists())
}

/// Submodules keep their own repositories there, with commits nothing else has.
fn keeps_modules(git_dir: &Path) -> bool {
    std::fs::read_dir(git_dir.join("modules")).is_ok_and(|mut entries| entries.next().is_some())
}

/// Each `mode hash stage<TAB>path` record of the index, or of one path in it.
fn indexed(root: &Path, path: Option<&str>) -> Result<String, String> {
    let mut args = vec!["--literal-pathspecs", "ls-files", "-s", "-z"];
    if let Some(path) = path {
        args.extend(["--", path]);
    }
    text(root, &args)
}

fn holds_submodules(root: &Path, git_dir: &Path) -> Result<bool, String> {
    let checked_out = |record: &str| {
        record.starts_with("160000") && record.split_once('\t').is_some_and(|(_, path)| root.join(path).join(".git").exists())
    };
    Ok(keeps_modules(git_dir) || indexed(root, None)?.split('\0').any(checked_out))
}

/// Whether both name one folder, however each is spelled.
#[cfg(unix)]
fn same_folder(one: &Path, other: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    let identity = |path: &Path| std::fs::metadata(path).map(|data| (data.dev(), data.ino())).ok();
    identity(one).is_some_and(|found| identity(other) == Some(found))
}

#[cfg(not(unix))]
fn same_folder(one: &Path, other: &Path) -> bool {
    one.canonicalize().ok().is_some_and(|found| other.canonicalize().ok() == Some(found))
}

/// Which of `paths` are `root` or sit inside it, however each is spelled.
fn contains(root: &Path, paths: &[String]) -> Vec<bool> {
    let inside = |path: &Path| path.ancestors().any(|above| same_folder(above, root));
    // As written, and as it resolves: a link may lead straight to a subfolder.
    paths.iter().map(Path::new).map(|path| inside(path) || path.canonicalize().is_ok_and(|real| inside(&real))).collect()
}

/// Whether a commit would be lost with whatever points at it from a worktree.
fn only_here(cwd: &Path, commit: &str) -> Result<bool, String> {
    Ok(text(cwd, &["for-each-ref", "--count=1", "--contains", commit, "refs/heads", "refs/remotes", "refs/tags"])?.is_empty())
}

/// Why the worktree at `root` must stay, whatever the user says.
fn refusal(root: &Path, git_dir: &Path, trees: &[Worktree]) -> Result<Option<String>, String> {
    let own = trees.iter().find(|entry| Path::new(&entry.path) == root);
    let own = own.ok_or("git does not list this worktree")?;
    if let Some(reason) = &own.locked {
        let reason = if reason.is_empty() { "no reason given" } else { reason };
        return Ok(Some(format!("This worktree is locked ({reason}). Unlock it with git worktree unlock first.")));
    }
    let inside = |path: &Path| path.ancestors().any(|above| same_folder(above, root));
    if let Some(held) = trees.iter().find(|entry| entry.path != own.path && inside(Path::new(&entry.path))) {
        return Ok(Some(format!("Another worktree sits inside this folder: {}. Remove that one first.", held.path)));
    }
    if under_way(git_dir) {
        return Ok(Some("A rebase, merge, cherry-pick or bisect is in progress there. Finish or abort it first.".to_string()));
    }
    if holds_submodules(root, git_dir)? {
        return Ok(Some("It holds submodules, whose own commits would be lost with it. Delete it by hand once they are safe.".to_string()));
    }
    if own.branch.is_none() && only_here(root, "HEAD")? {
        return Ok(Some("It is on no branch and has commits that nothing else keeps. Create a branch there first.".to_string()));
    }
    Ok(None)
}

/// Whether the file or link at `path` is the one the index holds.
fn as_indexed(root: &Path, path: &str) -> Result<bool, String> {
    let record = indexed(root, Some(path))?;
    let mut fields = record.split_whitespace();
    let (Some(mode), Some(blob)) = (fields.next(), fields.next()) else {
        return Ok(false);
    };
    // A link is what it says, not what it leads to.
    match (mode == "120000", std::fs::read_link(root.join(path))) {
        (true, Ok(target)) => Ok(text(root, &["cat-file", "blob", blob])? == target.to_string_lossy()),
        (false, Ok(_)) => Ok(false),
        (_, Err(_)) => Ok(text(root, &["hash-object", "--", path])?.trim_end() == blob),
    }
}

/// The files marked to be overlooked by `status` that are not as git has them.
fn overlooked(root: &Path) -> Result<Vec<String>, String> {
    let listed = text(root, &["ls-files", "-v", "-z"])?;
    let mut edited = Vec::new();
    for (mark, path) in listed.split('\0').filter_map(|record| record.split_once(' ')) {
        let flagged = mark == "S" || mark.chars().all(|letter| letter.is_ascii_lowercase());
        // A sparse checkout leaves most of them out of the folder.
        if flagged && root.join(path).symlink_metadata().is_ok() && !as_indexed(root, path)? {
            edited.push(path.to_string());
        }
    }
    Ok(edited)
}

/// The changed and the ignored paths of `root`. Untracked files are asked for by
/// name, since a repository may be set to hide them.
fn pending(root: &Path) -> Result<(Vec<String>, Vec<String>), String> {
    let said = text(root, &["status", "--porcelain", "-z", "--ignored=matching", "--untracked-files=all", "--ignore-submodules=none"])?;
    let (mut changes, mut ignored) = (overlooked(root)?, Vec::new());
    let mut records = said.split('\0').filter(|record| !record.is_empty());
    while let Some(record) = records.next() {
        let (code, path) = record.split_at_checked(3).ok_or("git answered an unreadable status")?;
        if code.starts_with("!!") {
            ignored.push(path.to_string());
            continue;
        }
        // Git names a folder whole only when it is a repository of its own.
        changes.push(if path.ends_with('/') { format!("{path} (a git repository)") } else { path.to_string() });
        if code.contains(['R', 'C']) {
            // The path it came from follows.
            records.next();
        }
    }
    Ok((changes, ignored))
}

/// `None` when `cwd` is gone or is not inside a linked worktree.
pub fn inspect(cwd: &Path) -> Result<Option<Leftovers>, String> {
    if !is_linked(cwd)? {
        return Ok(None);
    }
    let root = text(cwd, &["rev-parse", "--show-toplevel"])?;
    let root = Path::new(root.trim_end_matches('\n'));
    let trees = list(cwd)?;
    let (git_dir, _) = git_folders(cwd).ok_or("git did not say where the folder is")?;
    let (changes, ignored) = pending(root)?;
    Ok(Some(Leftovers {
        root: root.to_string_lossy().into_owned(),
        branch: trees.iter().find(|entry| Path::new(&entry.path) == root).and_then(|entry| entry.branch.clone()),
        changes,
        ignored,
        refusal: refusal(root, &git_dir, &trees)?,
    }))
}

/// Deletes the folder of the linked worktree `repo` was opened in. The branch
/// stays; uncommitted changes go only with `force`.
pub fn remove(repo: &Repo, force: bool) -> Result<(), String> {
    let cwd = repo.opened();
    let found = inspect(cwd)?.ok_or("this folder is not a linked worktree")?;
    if let Some(refusal) = found.refusal {
        return Err(refusal);
    }
    if !force && !found.changes.is_empty() {
        return Err("it has uncommitted changes".to_string());
    }
    let (own, common) = git_folders(cwd).ok_or("this folder is not a linked worktree")?;
    let common = common.to_str().ok_or("the folder name is not valid text")?;
    // From the repository, so that no git process sits in the folder it deletes.
    let mut args = vec!["-C", common, "worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.push(&found.root);
    repo.local(&args, None).map(drop).map_err(|failure| {
        // Git can give up after unregistering it and deleting part of it.
        if own.join("HEAD").exists() || !Path::new(&found.root).exists() {
            return failure;
        }
        format!("{failure}\nThe folder is only partly deleted and git no longer lists it. What is left is in {}", found.root)
    })
}

/// What the record of a worktree without a folder alone still keeps, and what
/// the user can do about it.
fn kept_by(common: &Path, record: &Path) -> Result<Option<(&'static str, String)>, String> {
    let head = std::fs::read_to_string(record.join("HEAD")).map_err(|error| error.to_string())?;
    let head = head.trim_end();
    if !head.starts_with("ref: ") && only_here(common, head)? {
        let advice = format!("Keep it with git branch <name> {head}, then clean up again.");
        return Ok(Some(("is on no branch and has commits that nothing else keeps", advice)));
    }
    let advice = || "If the folder only moved, recover it with git worktree repair. To give up what is there, run git worktree prune yourself.".to_string();
    if under_way(record) {
        return Ok(Some(("has an operation in progress", advice())));
    }
    if keeps_modules(record) {
        return Ok(Some(("has submodules with their own commits", advice())));
    }
    let git_dir = record.to_str().ok_or("the folder name is not valid text")?;
    let staged = text(common, &["--git-dir", git_dir, "diff", "--cached", "--name-only", "HEAD", "--"])?;
    Ok((!staged.is_empty()).then(|| ("has staged changes", advice())))
}

/// Why pruning, which takes every record without a folder at once, must not run.
fn stranded(common: &Path) -> Result<Option<String>, String> {
    let Ok(records) = std::fs::read_dir(common.join("worktrees")) else {
        return Ok(None);
    };
    for record in records.flatten().map(|entry| entry.path()) {
        let Ok(link) = std::fs::read_to_string(record.join("gitdir")) else {
            continue;
        };
        let link = record.join(link.trim_end());
        if record.join("locked").exists() || link.exists() {
            continue;
        }
        if let Some((what, advice)) = kept_by(common, &record)? {
            let folder = link.parent().unwrap_or(&link).display();
            return Ok(Some(format!("Nothing was forgotten: {folder} {what}. {advice}")));
        }
    }
    Ok(None)
}

/// Forgets the worktrees whose folder is gone, unless one of their records is
/// all that keeps some work. Locked ones and branches stay.
pub fn prune(repo: &Repo) -> Result<(), String> {
    let (_, common) = git_folders(repo.opened()).ok_or("not a git repository")?;
    if let Some(reason) = stranded(&common)? {
        return Err(reason);
    }
    repo.local(&["worktree", "prune"], None).map(drop)
}

#[tauri::command(async)]
pub fn worktree_linked(cwd: String) -> Result<Option<bool>, String> {
    linked_if_there(Path::new(&cwd))
}

#[tauri::command(async)]
pub fn worktree_inspect(cwd: String) -> Result<Option<Leftovers>, String> {
    inspect(Path::new(&cwd))
}

#[tauri::command(async)]
pub fn worktree_contains(root: String, paths: Vec<String>) -> Vec<bool> {
    contains(Path::new(&root), &paths)
}

#[tauri::command]
pub async fn worktree_remove(running: State<'_, Running>, manager: State<'_, PtyManager>, cwd: String, force: bool) -> Result<(), String> {
    act(running, manager, cwd, move |repo| remove(repo, force)).await
}

#[tauri::command]
pub async fn worktree_prune(running: State<'_, Running>, manager: State<'_, PtyManager>, cwd: String) -> Result<(), String> {
    act(running, manager, cwd, prune).await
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
    use crate::git::has_ref;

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
    fn a_path_that_leads_inside_by_another_name_is_inside() {
        let dir = empty_dir("wt-contains");
        let root = dir.join("fix");
        for folder in ["fix/app", "fix-2"] {
            std::fs::create_dir_all(dir.join(folder)).expect("folder");
        }
        std::os::unix::fs::symlink(root.join("app"), dir.join("link")).expect("link");
        let within = |path: &str| contains(&root, &[dir.join(path).display().to_string()]) == [true];

        for inside in ["fix", "fix/app", "fix/gone", "link"] {
            assert!(within(inside), "{inside}");
        }
        for outside in ["fix-2", "gone", ""] {
            assert!(!within(outside), "{outside:?}");
        }
        // Only where the file system takes both spellings for one folder.
        if dir.join("FIX").exists() {
            assert!(within("FIX/app"));
        }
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
            locked: None,
            prunable: missing,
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

    /// A repository ignoring `.env` and `deps/`, with a linked worktree of it.
    fn linked(name: &str) -> (PathBuf, PathBuf) {
        let dir = committed(name);
        write(&dir, ".gitignore", ".env\ndeps/\n");
        commit_all(&dir);
        let _beside = beside(&dir);
        let folder = create(&repo(&dir), "fix", "main").expect("create").path;
        (dir, PathBuf::from(folder))
    }

    fn inside(folder: &Path) -> Leftovers {
        inspect(folder).expect("inspect").expect("a linked worktree")
    }

    #[test]
    fn ignored_files_are_named_before_removing() {
        let (_dir, folder) = linked("wt-ignored");
        write(&folder, ".env", "A=1\n");
        write(&folder, "deps/a/index", "x");
        write(&folder, "deps/b/index", "x");

        let found = inside(&folder);

        assert_eq!(found.ignored, [".env", "deps/"]);
        assert_eq!((found.branch.as_deref(), found.changes.len(), found.refusal), (Some("fix"), 0, None));
        assert_eq!(Path::new(&found.root), folder);
    }

    #[test]
    fn a_clean_worktree_is_removed_and_its_branch_stays() {
        let (dir, folder) = linked("wt-remove");

        remove(&repo(&folder), false).expect("remove");

        assert!(!folder.exists());
        assert!(has_ref(&dir, "refs/heads/fix").expect("ref"));
        assert_eq!(list(&dir).expect("list").len(), 1);
    }

    #[test]
    fn changes_are_counted_and_only_force_removes_them() {
        let (dir, folder) = linked("wt-changes");
        run(&dir, &["config", "status.showUntrackedFiles", "no"]);
        write(&folder, "a", "edited\n");
        write(&folder, "new", "new\n");

        assert_eq!(inside(&folder).changes, ["a", "new"]);
        remove(&repo(&folder), false).expect_err("has changes");
        assert!(folder.join("new").exists());
        remove(&repo(&folder), true).expect("forced");
        assert!(!folder.exists());
    }

    #[test]
    fn the_main_checkout_is_never_removed() {
        let (dir, _folder) = linked("wt-main");

        assert_eq!(inspect(&dir), Ok(None));
        assert_eq!(is_linked(&dir), Ok(false));
        remove(&repo(&dir), true).expect_err("main");
        assert!(dir.join("a").exists());
    }

    #[test]
    fn a_worktree_made_by_hand_anywhere_is_a_linked_one() {
        let dir = committed("wt-hand");
        let folder = empty_dir("wt-hand-other").join("mine");
        run(&dir, &["worktree", "add", "-q", "-b", "mine", folder.to_str().expect("utf-8")]);

        assert_eq!(is_linked(&folder), Ok(true));
        assert_eq!(inside(&folder).refusal, None);
    }

    #[test]
    fn a_folder_that_is_gone_has_nothing_to_inspect() {
        let (_dir, folder) = linked("wt-vanished");
        std::fs::remove_dir_all(&folder).expect("remove");

        assert_eq!(inspect(&folder), Ok(None));
        assert_eq!(linked_if_there(&folder), Ok(None));
    }

    #[test]
    fn a_locked_one_says_why_and_is_not_removed() {
        let (dir, folder) = linked("wt-locked");
        run(&dir, &["worktree", "lock", "--reason", "on a usb disk", folder.to_str().expect("utf-8")]);

        let refusal = inside(&folder).refusal.expect("refused");
        assert!(refusal.contains("on a usb disk"), "{refusal}");
        remove(&repo(&folder), true).expect_err("locked");
        assert!(folder.exists());
    }

    #[test]
    fn commits_that_no_branch_keeps_are_not_thrown_away() {
        let (_dir, folder) = linked("wt-detached");
        run(&folder, &["checkout", "-q", "--detach"]);
        assert_eq!(inside(&folder).refusal, None);
        run(&folder, &["commit", "-q", "--allow-empty", "-m", "loose"]);

        let refusal = inside(&folder).refusal.expect("refused");
        assert!(refusal.contains("branch"), "{refusal}");
        remove(&repo(&folder), true).expect_err("loose commits");
        assert!(folder.exists());
    }

    #[test]
    fn one_holding_another_worktree_is_not_removed() {
        let (dir, folder) = linked("wt-holding");
        let held = folder.join("deps/inner");
        run(&dir, &["worktree", "add", "-q", "-b", "inner", held.to_str().expect("utf-8")]);

        assert!(inside(&folder).refusal.is_some());
        remove(&repo(&folder), true).expect_err("holds another");
        assert!(held.exists());
    }

    #[test]
    fn pruning_forgets_only_what_has_no_folder() {
        let (dir, folder) = linked("wt-prune");
        let kept = create(&repo(&dir), "kept", "main").expect("create").path;
        let locked = create(&repo(&dir), "away", "main").expect("create").path;
        run(&dir, &["worktree", "lock", &locked]);
        std::fs::remove_dir_all(&folder).expect("remove");
        std::fs::remove_dir_all(&locked).expect("remove");
        assert_eq!(list(&dir).expect("list").iter().filter(|entry| entry.prunable).count(), 1);

        prune(&repo(&dir)).expect("prune");

        let left: Vec<String> = list(&dir).expect("list").into_iter().map(|entry| entry.path).collect();
        assert_eq!(left, [dir.to_string_lossy().into_owned(), locked, kept]);
        assert!(has_ref(&dir, "refs/heads/fix").expect("ref"));
    }


    fn refused(folder: &Path, about: &str) {
        let refusal = inside(folder).refusal.expect("refused");
        assert!(refusal.contains(about), "{refusal}");
        remove(&repo(folder), true).expect_err("refused");
        assert!(folder.exists());
    }

    /// Stops a rebase half way, which leaves a clean folder.
    fn half_rebased(folder: &Path) {
        run(folder, &["commit", "-q", "--allow-empty", "-m", "one"]);
        let stopped = crate::git::git_command(folder).args(["rebase", "--exec", "false", "HEAD~1"]).output().expect("git");
        assert!(!stopped.status.success());
    }

    #[test]
    fn one_with_submodules_is_not_removed() {
        let library = committed("wt-held-library");
        let (_dir, folder) = linked("wt-held-sub");
        let source = library.to_str().expect("utf-8");
        run(&folder, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", source, "lib"]);
        commit_all(&folder);

        refused(&folder, "submodule");
    }

    #[test]
    fn one_in_the_middle_of_an_operation_is_not_removed() {
        let (_dir, folder) = linked("wt-rebasing");
        half_rebased(&folder);

        refused(&folder, "in progress");
    }

    #[test]
    fn edits_git_was_told_to_overlook_are_changes_all_the_same() {
        let (_dir, folder) = linked("wt-overlooked");
        write(&folder, "b", "kept\n");
        commit_all(&folder);
        run(&folder, &["update-index", "--skip-worktree", "a"]);
        run(&folder, &["update-index", "--assume-unchanged", "b"]);
        assert!(inside(&folder).changes.is_empty());

        write(&folder, "a", "mine\n");
        write(&folder, "b", "mine\n");

        assert_eq!(inside(&folder).changes, ["a", "b"]);
        remove(&repo(&folder), false).expect_err("edited");
        assert!(folder.exists());
    }

    #[test]
    fn untracked_files_are_named_and_a_repository_among_them_is_told_apart() {
        let (_dir, folder) = linked("wt-named");
        write(&folder, "notes/one", "1");
        write(&folder, "vendor/x/file", "1");
        run(&folder.join("vendor/x"), &["init", "-q"]);

        assert_eq!(inside(&folder).changes, ["notes/one", "vendor/x/ (a git repository)"]);
    }

    #[test]
    fn a_worktree_held_under_another_spelling_is_still_seen() {
        let (dir, folder) = linked("wt-spelled");
        let other = folder.with_file_name("FIX");
        // Only where names ignore their case can it be spelled another way.
        if !other.is_dir() {
            return;
        }
        let held = other.join("deps/inner");
        run(&dir, &["worktree", "add", "-q", "-b", "inner", held.to_str().expect("utf-8")]);

        refused(&folder, "Another worktree");
    }

    #[test]
    fn a_removal_git_leaves_half_done_says_where_the_rest_is() {
        use std::os::unix::fs::PermissionsExt;
        let (_dir, folder) = linked("wt-partial");
        write(&folder, "kept/file", "1\n");
        commit_all(&folder);
        let mode = |bits| std::fs::set_permissions(folder.join("kept"), std::fs::Permissions::from_mode(bits)).expect("chmod");
        mode(0o555);

        let failure = remove(&repo(&folder), false).expect_err("cannot delete");

        mode(0o755);
        assert!(failure.contains("partly deleted") && failure.contains(folder.to_str().expect("utf-8")), "{failure}");
    }

    #[test]
    fn pruning_is_refused_while_a_record_alone_keeps_work() {
        type Leaves = fn(&Path);
        let cases: [(&str, &str, Leaves); 3] = [
            ("wt-prune-loose", "no branch", |folder| {
                run(folder, &["checkout", "-q", "--detach"]);
                run(folder, &["commit", "-q", "--allow-empty", "-m", "loose"]);
            }),
            ("wt-prune-staged", "staged", |folder| {
                write(folder, "new", "new\n");
                run(folder, &["add", "new"]);
            }),
            ("wt-prune-rebasing", "in progress", half_rebased),
        ];
        for (name, about, leaves) in cases {
            let (dir, folder) = linked(name);
            leaves(&folder);
            std::fs::remove_dir_all(&folder).expect("remove");

            let failure = prune(&repo(&dir)).expect_err(name);

            // A branch saves loose commits, and nothing else.
            assert_eq!(failure.contains("git branch"), about == "no branch", "{failure}");

            assert!(failure.contains(about), "{failure}");
            assert_eq!(list(&dir).expect("list").len(), 2, "{name}");
        }
    }


    #[test]
    fn an_overlooked_link_counts_only_when_it_points_elsewhere() {
        use std::os::unix::fs::symlink;
        let (_dir, folder) = linked("wt-link");
        write(&folder, "into/file", "1\n");
        symlink("a", folder.join("to-file")).expect("link");
        symlink("into", folder.join("to-folder")).expect("link");
        symlink("nowhere", folder.join("dangling")).expect("link");
        commit_all(&folder);
        for name in ["to-file", "to-folder", "dangling"] {
            run(&folder, &["update-index", "--skip-worktree", name]);
        }
        assert!(inside(&folder).changes.is_empty());

        std::fs::remove_file(folder.join("dangling")).expect("remove");
        symlink("elsewhere", folder.join("dangling")).expect("link");

        assert_eq!(inside(&folder).changes, ["dangling"]);
    }

}
