//! Reads and changes a repository through the `git` command line, never through a shell.
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;

const DIFF_LIMIT: usize = 2 * 1024 * 1024;
/// Untracked files larger than this are not read to count their lines.
const COUNTED_FILE_LIMIT: u64 = 1024 * 1024;

/// Lines added and removed; `None` when they cannot be counted, as in binary files.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct LineStat {
    pub added: Option<u32>,
    pub removed: Option<u32>,
}

const NOT_COUNTED: LineStat = LineStat {
    added: None,
    removed: None,
};

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ChangeKind {
    Modified,
    Added,
    Deleted,
    Renamed,
    Untracked,
    Conflicted,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    /// Relative to the repository root.
    pub path: String,
    pub old_path: Option<String>,
    pub kind: ChangeKind,
    pub staged: Option<LineStat>,
    pub unstaged: Option<LineStat>,
}

/// Taken as written, from the root: no globs and no options.
pub(crate) fn spec(path: &str) -> String {
    format!(":(top,literal){path}")
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct GitStatus {
    /// The branch name, or the short commit when the head is detached.
    pub branch: String,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    /// Where the folder asked about is inside the repository, as `app/`; empty at its root.
    /// The paths of the files are written from the root.
    pub prefix: String,
    pub files: Vec<ChangedFile>,
    /// A merge was started and is not committed yet.
    pub merging: bool,
}

pub(crate) fn git_command(dir: &Path) -> Command {
    let mut command = Command::new("git");
    crate::process::hide_window(&mut command);
    command
        // A repository's own settings must not run programs just by being looked at.
        .args(["-c", "core.fsmonitor=false"])
        .current_dir(dir)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C")
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_INDEX_FILE")
        .stdin(Stdio::null());
    // Tests must not depend on the developer's own settings.
    if cfg!(test) {
        command
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env_remove("GIT_SSH")
            .env_remove("GIT_SSH_COMMAND");
    }
    command
}

fn cannot_run(error: std::io::Error) -> String {
    format!("cannot run git: {error}")
}

fn failure(stderr: &[u8]) -> String {
    String::from_utf8_lossy(stderr).trim().to_string()
}

pub(crate) fn text(dir: &Path, args: &[&str]) -> Result<String, String> {
    let output = git_command(dir).args(args).output().map_err(cannot_run)?;
    if !output.status.success() {
        return Err(failure(&output.stderr));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// The repository's root, where `cwd` is inside it, as `app/`, and its git folder; `None` outside one.
fn located(cwd: &Path) -> Result<Option<(PathBuf, String, PathBuf)>, String> {
    match text(cwd, &["rev-parse", "--absolute-git-dir", "--show-toplevel", "--show-prefix"]) {
        Ok(said) => {
            // The prefix is the last line, and empty at the root.
            let lines = said.strip_suffix('\n').unwrap_or(&said);
            let unsaid = "git did not say where the folder is";
            let (git_dir, rest) = lines.split_once('\n').ok_or(unsaid)?;
            let (root, prefix) = rest.rsplit_once('\n').ok_or(unsaid)?;
            Ok(Some((PathBuf::from(root), prefix.to_string(), PathBuf::from(git_dir))))
        }
        Err(error) if error.contains("not a git repository") => Ok(None),
        Err(error) => Err(error),
    }
}

/// The folder where git keeps the index and `HEAD` of `cwd`; `None` outside a repository.
pub(crate) fn git_folder(cwd: &Path) -> Result<Option<PathBuf>, String> {
    Ok(located(cwd)?.map(|(_, _, folder)| folder))
}

/// The repository's root, or `None` when `cwd` is not inside one.
pub(crate) fn repository(cwd: &Path) -> Result<Option<PathBuf>, String> {
    Ok(located(cwd)?.map(|(root, _, _)| root))
}

/// Line counts by new path, with the old path of renamed files.
type Counts = HashMap<String, (LineStat, Option<String>)>;

fn parse_numstat(listing: &str) -> Counts {
    let mut records = listing.split('\0');
    let mut counts = Counts::new();
    while let Some(record) = records.next() {
        let mut fields = record.splitn(3, '\t');
        let (Some(added), Some(removed), Some(path)) =
            (fields.next(), fields.next(), fields.next())
        else {
            continue;
        };
        // A rename leaves the path empty and sends the old and new ones after it.
        let (old, path) = match path {
            "" => (records.next(), records.next().unwrap_or_default()),
            path => (None, path),
        };
        let stat = LineStat {
            added: added.parse().ok(),
            removed: removed.parse().ok(),
        };
        counts.insert(path.to_string(), (stat, old.map(str::to_string)));
    }
    counts
}

fn numstat(root: &Path, staged: bool) -> Result<Counts, String> {
    let mut args = vec![
        "diff",
        "--numstat",
        "-z",
        "-M",
        "--no-ext-diff",
        "--no-textconv",
    ];
    if staged {
        args.push("--cached");
    }
    Ok(parse_numstat(&text(root, &args)?))
}

fn read_header(status: &mut GitStatus, commit: &mut String, header: &str) {
    let Some((key, value)) = header.split_once(' ') else {
        return;
    };
    match key {
        "branch.oid" => *commit = value.chars().take(7).collect(),
        "branch.head" => status.branch = value.to_string(),
        "branch.upstream" => status.upstream = Some(value.to_string()),
        "branch.ab" => {
            let mut counts = value
                .split(' ')
                .map(|count| count[1..].parse().unwrap_or(0));
            status.ahead = counts.next().unwrap_or(0);
            status.behind = counts.next().unwrap_or(0);
        }
        _ => {}
    }
}

/// One porcelain v2 entry. `fields` is how many the record has, the path being the last.
fn entry(record: &str, fields: usize, renamed: bool) -> Option<ChangedFile> {
    let parts: Vec<&str> = record.splitn(fields, ' ').collect();
    let mut sides = parts.first()?.chars();
    let (index, tree) = (sides.next()?, sides.next()?);
    let kind = if renamed {
        ChangeKind::Renamed
    } else if index == 'A' {
        ChangeKind::Added
    } else if index == 'D' || tree == 'D' {
        ChangeKind::Deleted
    } else {
        ChangeKind::Modified
    };
    Some(ChangedFile {
        path: (*parts.get(fields - 1)?).to_string(),
        old_path: None,
        kind,
        staged: (index != '.').then_some(NOT_COUNTED),
        unstaged: (tree != '.').then_some(NOT_COUNTED),
    })
}

/// A file that only has a working tree side.
fn unstaged_only(path: &str, kind: ChangeKind) -> ChangedFile {
    ChangedFile {
        path: path.to_string(),
        old_path: None,
        kind,
        staged: None,
        unstaged: Some(NOT_COUNTED),
    }
}

/// A file taken out of git and kept on disk is listed as removed and again as
/// untracked: the removal says it all.
fn drop_listed_twice(files: &mut Vec<ChangedFile>) {
    let removed: HashSet<String> = files
        .iter()
        .filter(|file| file.kind == ChangeKind::Deleted && file.unstaged.is_none())
        .map(|file| file.path.clone())
        .collect();
    files.retain(|file| file.kind != ChangeKind::Untracked || !removed.contains(&file.path));
}

fn parse_status(listing: &str) -> GitStatus {
    let mut status = GitStatus::default();
    let mut commit = String::new();
    let mut records = listing.split('\0');
    while let Some(record) = records.next() {
        let Some((tag, rest)) = record.split_once(' ') else {
            continue;
        };
        let file = match tag {
            "#" => {
                read_header(&mut status, &mut commit, rest);
                None
            }
            "1" => entry(rest, 8, false),
            "2" => entry(rest, 9, true).map(|mut file| {
                file.old_path = records.next().map(str::to_string);
                file
            }),
            "u" => rest
                .splitn(10, ' ')
                .nth(9)
                .map(|path| unstaged_only(path, ChangeKind::Conflicted)),
            "?" => Some(unstaged_only(rest, ChangeKind::Untracked)),
            _ => None,
        };
        status.files.extend(file);
    }
    drop_listed_twice(&mut status.files);
    if status.branch == "(detached)" {
        status.branch = commit;
    }
    status
}

fn untracked_stat(path: &Path) -> LineStat {
    // Only regular files are read: a link or a pipe could lead anywhere or never end.
    let countable = fs::symlink_metadata(path)
        .is_ok_and(|meta| meta.is_file() && meta.len() <= COUNTED_FILE_LIMIT);
    match countable.then(|| fs::read(path)) {
        Some(Ok(bytes)) if !bytes.contains(&0) => {
            let breaks = bytes.iter().filter(|byte| **byte == b'\n').count();
            let unfinished = bytes.last().is_some_and(|byte| *byte != b'\n');
            LineStat {
                added: u32::try_from(breaks + usize::from(unfinished)).ok(),
                removed: Some(0),
            }
        }
        _ => NOT_COUNTED,
    }
}

/// `None` when `cwd` is not inside a repository.
pub fn status(cwd: &Path) -> Result<Option<GitStatus>, String> {
    let Some((root, prefix, git_dir)) = located(cwd)? else {
        return Ok(None);
    };
    let listing = text(
        &root,
        &[
            "status",
            "--porcelain=v2",
            "--branch",
            "-z",
            "--untracked-files=all",
        ],
    )?;
    let mut status = parse_status(&listing);
    status.prefix = prefix;
    status.merging = git_dir.join("MERGE_HEAD").exists();
    let (staged, unstaged) = (numstat(&root, true)?, numstat(&root, false)?);
    for file in &mut status.files {
        let count = |counts: &Counts| {
            counts
                .get(&file.path)
                .map_or(NOT_COUNTED, |(stat, _)| *stat)
        };
        file.staged = file.staged.map(|_| count(&staged));
        file.unstaged = match file.kind {
            ChangeKind::Untracked => Some(untracked_stat(&root.join(&file.path))),
            _ => file.unstaged.map(|_| count(&unstaged)),
        };
    }
    Ok(Some(status))
}

/// Reads at most `DIFF_LIMIT` bytes, so a huge diff never sits whole in memory.
pub(crate) fn capped_diff(root: &Path, args: &[&str]) -> Result<String, String> {
    let mut child = git_command(root)
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(cannot_run)?;
    let mut bytes = Vec::new();
    if let Some(stdout) = child.stdout.take() {
        // The pipe closes here, which stops git if it still has output to write.
        stdout
            .take(DIFF_LIMIT as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(cannot_run)?;
    }
    let output = child.wait_with_output().map_err(cannot_run)?;
    if bytes.len() > DIFF_LIMIT {
        bytes.truncate(DIFF_LIMIT);
        return Ok(String::from_utf8_lossy(&bytes).into_owned() + "\n… diff cut at 2 MiB\n");
    }
    // With `--no-index`, 1 means the files differ.
    if !matches!(output.status.code(), Some(0 | 1)) {
        return Err(failure(&output.stderr));
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// The unified diff of one file, on its staged or its working tree side.
pub fn diff(cwd: &Path, path: &str, staged: bool) -> Result<String, String> {
    let root = repository(cwd)?.ok_or("not a git repository")?;
    let mut args = vec!["diff", "--no-color", "--no-ext-diff", "--no-textconv", "-M"];
    let file = spec(path);
    let untracked = !staged
        && !text(
            &root,
            &[
                "ls-files",
                "--others",
                "--exclude-standard",
                "-z",
                "--",
                &file,
            ],
        )?
        .is_empty();
    if untracked {
        args.extend(["--no-index", "--", "/dev/null", path]);
        return capped_diff(&root, &args);
    }
    if staged {
        args.push("--cached");
    }
    // Without the old path a rename would read as a brand new file.
    let renamed_from = numstat(&root, staged)?
        .remove(path)
        .and_then(|(_, old)| old)
        .map(|old| spec(&old));
    args.extend(["--", &file]);
    args.extend(renamed_from.as_deref());
    capped_diff(&root, &args)
}

/// The unified diff of one file from the last commit to the working tree, whatever is staged.
pub fn diff_head(cwd: &Path, path: &str) -> Result<String, String> {
    let root = repository(cwd)?.ok_or("not a git repository")?;
    let file = spec(path);
    capped_diff(&root, &["diff", "HEAD", "--no-color", "--no-ext-diff", "--no-textconv", "--", &file])
}

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct BranchList {
    /// The branch name, or the short commit when the head is detached.
    pub current: String,
    pub local: Vec<String>,
    /// Named with their remote, as in `origin/main`.
    pub remote: Vec<String>,
    /// The main branch by name, without its remote.
    #[serde(rename = "default")]
    pub default_branch: Option<String>,
    /// The other local branches switched to lately, the latest first.
    pub recent: Vec<String>,
    /// When the last commit of each branch was made, in seconds since the epoch.
    pub updated: BTreeMap<String, i64>,
}

const REMOTE_PREFIX: &str = "refs/remotes/origin/";
const RECENT_BRANCHES: usize = 5;
/// How far back in the reflog the recent branches are looked for.
const REFLOG_ENTRIES: &str = "200";

/// The branch `origin` calls its default, else its `main` or `master`.
pub(crate) fn remote_default(root: &Path) -> Option<String> {
    let head = text(root, &["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]);
    let named = head.ok().and_then(|head| head.trim_end().strip_prefix(REMOTE_PREFIX).map(str::to_string));
    named.or_else(|| main_branch(root, REMOTE_PREFIX))
}

/// `main`, or else `master`, among the branches under `prefix`.
fn main_branch(root: &Path, prefix: &str) -> Option<String> {
    ["main", "master"]
        .into_iter()
        .find(|name| has_ref(root, &format!("{prefix}{name}")).unwrap_or(false))
        .map(str::to_string)
}

/// The local branches the head was switched to, the latest first.
fn recent_branches(root: &Path, local: &[String], default: Option<&str>) -> Vec<String> {
    // A repository without commits has no reflog to read.
    let log = text(root, &["reflog", "show", "--no-show-signature", "-n", REFLOG_ENTRIES, "--format=%gs", "HEAD"]).unwrap_or_default();
    let mut recent: Vec<String> = Vec::new();
    for switch in log.lines().filter_map(|line| line.strip_prefix("checkout: moving from ")) {
        let Some((_, to)) = switch.split_once(" to ") else {
            continue;
        };
        let listed = local.iter().any(|name| name == to);
        if listed && default != Some(to) && !recent.iter().any(|name| name == to) {
            recent.push(to.to_string());
        }
    }
    recent.truncate(RECENT_BRANCHES);
    recent
}

pub(crate) fn has_ref(root: &Path, name: &str) -> Result<bool, String> {
    let status = git_command(root)
        .args(["show-ref", "--verify", "--quiet", name])
        .status()
        .map_err(cannot_run)?;
    Ok(status.success())
}

fn current_branch(root: &Path) -> Result<String, String> {
    let head = match text(root, &["symbolic-ref", "--quiet", "HEAD"]) {
        Ok(head) => head,
        // A detached head names no branch.
        Err(_) => text(root, &["rev-parse", "--short=7", "HEAD"])?,
    };
    Ok(head.trim_end().trim_start_matches("refs/heads/").to_string())
}

pub fn branches(cwd: &Path) -> Result<BranchList, String> {
    let root = repository(cwd)?.ok_or("not a git repository")?;
    let listing = text(
        &root,
        &[
            "for-each-ref",
            "--format=%(refname)%00%(symref)%00%(committerdate:unix)",
            "refs/heads",
            "refs/remotes",
        ],
    )?;
    let mut list = BranchList {
        current: current_branch(&root)?,
        ..BranchList::default()
    };
    // A symbolic ref such as `origin/HEAD` is an alias of a branch already listed.
    for line in listing.lines() {
        let Some((name, date)) = line.split_once("\0\0") else {
            continue;
        };
        let (branches, short) = if let Some(local) = name.strip_prefix("refs/heads/") {
            (&mut list.local, local)
        } else if let Some(remote) = name.strip_prefix("refs/remotes/") {
            (&mut list.remote, remote)
        } else {
            continue;
        };
        branches.push(short.to_string());
        if let Ok(seconds) = date.parse() {
            list.updated.insert(short.to_string(), seconds);
        }
    }
    list.default_branch = remote_default(&root).or_else(|| main_branch(&root, "refs/heads/"));
    list.recent = recent_branches(&root, &list.local, list.default_branch.as_deref());
    Ok(list)
}

/// Only a plain branch name: never an option, nor shorthand such as `@{-1}`.
pub(crate) fn check_branch_name(root: &Path, name: &str) -> Result<(), String> {
    let expanded = text(root, &["check-ref-format", "--branch", name])?;
    // Git also accepts `@`, which every later command reads as `HEAD`.
    if name == "@" || expanded.trim_end_matches('\n') != name {
        return Err(format!("'{name}' is not a valid branch name"));
    }
    Ok(())
}

/// What to hand `git switch` for a branch that already exists. A remote one is
/// reached through the local branch of the same name, only if that one tracks it.
fn existing_target<'a>(root: &Path, branch: &'a str) -> Result<Vec<&'a str>, String> {
    let is_local = |name: &str| has_ref(root, &format!("refs/heads/{name}"));
    let remote = format!("refs/remotes/{branch}");
    if is_local(branch)? || !has_ref(root, &remote)? {
        return Ok(vec!["--no-guess", branch]);
    }
    let Some((_, local)) = branch.split_once('/') else {
        return Ok(vec!["--track", branch]);
    };
    // The name comes from the repository, so it could read as an option.
    check_branch_name(root, local)?;
    if !is_local(local)? {
        return Ok(vec!["--track", branch]);
    }
    let format = "--format=%(upstream)";
    let tracked = text(root, &["for-each-ref", format, &format!("refs/heads/{local}")])?;
    if tracked.trim_end() != remote {
        return Err(format!("'{local}' already exists and does not track '{branch}'"));
    }
    Ok(vec!["--no-guess", local])
}

/// What marks a stash as left by a switch, and on which branch.
fn stash_message(branch: &str) -> String {
    format!("pulso:{branch}")
}

/// The `stash@{n}` that holds the changes left on `branch`, the newest first.
fn stash_of(root: &Path, branch: &str) -> Result<Option<String>, String> {
    let wanted = stash_message(branch);
    let listing = text(root, &["stash", "list", "--format=%gs"])?;
    Ok(listing
        .lines()
        .position(|subject| subject.split_once(": ").is_some_and(|(_, message)| message == wanted))
        .map(|index| format!("stash@{{{index}}}")))
}

/// Applies `stash` and drops it, with what was staged still staged when git can; git keeps it if they conflict.
fn pop_stash(root: &Path, stash: &str) -> Result<(), String> {
    text(root, &["stash", "pop", "--index", stash]).or_else(|_| text(root, &["stash", "pop", stash])).map(drop)
}

/// Puts the uncommitted changes aside under the current branch. Returns whether there were any.
fn leave_changes(root: &Path) -> Result<bool, String> {
    let message = stash_message(&current_branch(root)?);
    let before = text(root, &["rev-parse", "-q", "--verify", "refs/stash"]).ok();
    text(root, &["stash", "push", "--include-untracked", "-m", &message])?;
    Ok(text(root, &["rev-parse", "-q", "--verify", "refs/stash"]).ok() != before)
}

/// Whether `name` is a local branch that no worktree has checked out.
fn is_free_branch(root: &Path, name: &str) -> Result<bool, String> {
    let listing = text(root, &["for-each-ref", "--format=%(refname)%00%(worktreepath)", name])?;
    // The pattern also matches branches below it, as `name/more`.
    Ok(listing.lines().any(|line| line.split_once('\0') == Some((name, ""))))
}

/// Whether deleting `name` would leave its commits only under a detached head.
fn only_head_keeps(root: &Path, name: &str) -> Result<bool, String> {
    if text(root, &["symbolic-ref", "--quiet", "HEAD"]).is_ok() {
        return Ok(false);
    }
    let holding = text(
        root,
        &["for-each-ref", "--format=%(refname)", "--contains", name, "refs/heads", "refs/remotes", "refs/tags"],
    )?;
    Ok(holding.lines().all(|other| other == name))
}

/// Deletes a local branch. `false` when git cannot tell that its commits are
/// kept elsewhere, which only `force` gives up.
pub fn delete_branch(cwd: &Path, branch: &str, force: bool) -> Result<bool, String> {
    let root = repository(cwd)?.ok_or("not a git repository")?;
    check_branch_name(&root, branch)?;
    if stash_of(&root, branch)?.is_some() {
        return Err(format!("'{branch}' has changes left on it. Switch to it and restore them first."));
    }
    let name = format!("refs/heads/{branch}");
    let free = is_free_branch(&root, &name)?;
    if !force && free && only_head_keeps(&root, &name)? {
        return Ok(false);
    }
    let flag = if force { "-D" } else { "-d" };
    match text(&root, &["branch", "-q", flag, branch]) {
        Ok(_) => Ok(true),
        // A branch in use or missing is refused for that, which forcing does not change.
        Err(_) if !force && free => Ok(false),
        Err(refusal) => Err(refusal),
    }
}

/// The branch checked out in `cwd`, or the short commit when none is.
pub fn branch_of(cwd: &Path) -> Result<String, String> {
    current_branch(&repository(cwd)?.ok_or("not a git repository")?)
}

/// Switches to `branch`, or creates it from the current commit. Git is never
/// forced and ignored files are never written over, so local content is either
/// carried over or the switch is refused. With `leave`, the uncommitted changes
/// are put aside on the branch they were made on instead of being carried over;
/// if the switch is refused they are given back.
pub fn checkout(cwd: &Path, branch: &str, create: bool, leave: bool) -> Result<(), String> {
    let root = repository(cwd)?.ok_or("not a git repository")?;
    check_branch_name(&root, branch)?;
    let mut args = vec!["switch", "--no-overwrite-ignore"];
    args.extend(if create {
        vec!["-c", branch]
    } else {
        existing_target(&root, branch)?
    });
    let left = leave && leave_changes(&root)?;
    let switched = text(&root, &args).map(drop);
    if let (Err(refusal), true) = (&switched, left) {
        pop_stash(&root, "stash@{0}").map_err(|failure| format!("{refusal}\nYour changes are still in the stash: {failure}"))?;
    }
    switched
}

/// How many files were left on the current branch by a switch; the newest stash counts.
pub fn stashed(cwd: &Path) -> Result<usize, String> {
    let root = repository(cwd)?.ok_or("not a git repository")?;
    let Some(stash) = stash_of(&root, &current_branch(&root)?)? else {
        return Ok(0);
    };
    // Older git cannot show the untracked files of a stash, which are kept in its third parent.
    let tracked = text(&root, &["stash", "show", "--name-only", &stash])?.lines().count();
    let untracked = text(&root, &["ls-tree", "-r", "--name-only", &format!("{stash}^3")]).map_or(0, |files| files.lines().count());
    Ok(tracked + untracked)
}

/// Brings back the changes left on the current branch. Git keeps them if they conflict.
pub fn restore_stash(cwd: &Path) -> Result<(), String> {
    let root = repository(cwd)?.ok_or("not a git repository")?;
    let stash = stash_of(&root, &current_branch(&root)?)?.ok_or("there is nothing left on this branch")?;
    pop_stash(&root, &stash)
}

#[tauri::command(async)]
pub fn git_branches(cwd: String) -> Result<BranchList, String> {
    branches(Path::new(&cwd))
}

#[tauri::command(async)]
pub fn git_checkout_branch(cwd: String, branch: String, create: bool, leave: bool) -> Result<(), String> {
    checkout(Path::new(&cwd), &branch, create, leave)
}

#[tauri::command(async)]
pub fn git_branch(cwd: String) -> Result<String, String> {
    branch_of(Path::new(&cwd))
}

#[tauri::command(async)]
pub fn git_delete_branch(cwd: String, branch: String, force: bool) -> Result<bool, String> {
    delete_branch(Path::new(&cwd), &branch, force)
}

#[tauri::command(async)]
pub fn git_stashed(cwd: String) -> Result<usize, String> {
    stashed(Path::new(&cwd))
}

#[tauri::command(async)]
pub fn git_restore_stash(cwd: String) -> Result<(), String> {
    restore_stash(Path::new(&cwd))
}

#[tauri::command(async)]
pub fn git_status(cwd: String) -> Result<Option<GitStatus>, String> {
    status(Path::new(&cwd))
}

#[tauri::command(async)]
pub fn git_diff_head(cwd: String, file_path: String) -> Result<String, String> {
    diff_head(Path::new(&cwd), &file_path)
}

#[tauri::command(async)]
pub fn git_diff(cwd: String, file_path: String, staged: bool) -> Result<String, String> {
    diff(Path::new(&cwd), &file_path, staged)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::fs;

    pub(crate) fn run(dir: &Path, args: &[&str]) {
        let output = git_command(dir).args(args).output().expect("git");
        assert!(
            output.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    pub(crate) fn empty_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pulso-git-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        // Resolved, because git reports the real path of the repository.
        dir.canonicalize().expect("canonical")
    }

    pub(crate) fn init(name: &str) -> PathBuf {
        let dir = empty_dir(name);
        run(&dir, &["init", "-q", "-b", "main"]);
        run(&dir, &["config", "user.name", "Test"]);
        run(&dir, &["config", "user.email", "test@example.com"]);
        dir
    }

    pub(crate) fn write(dir: &Path, file: &str, content: &str) {
        let path = dir.join(file);
        fs::create_dir_all(path.parent().expect("parent")).expect("dirs");
        fs::write(path, content).expect("write");
    }

    pub(crate) fn commit_all(dir: &Path) {
        run(dir, &["add", "-A"]);
        run(dir, &["commit", "-q", "-m", "commit"]);
    }

    pub(crate) fn read_status(dir: &Path) -> GitStatus {
        status(dir).expect("status").expect("a repository")
    }

    fn lines(added: u32, removed: u32) -> Option<LineStat> {
        Some(LineStat {
            added: Some(added),
            removed: Some(removed),
        })
    }

    const BINARY: Option<LineStat> = Some(LineStat {
        added: None,
        removed: None,
    });

    #[test]
    fn the_status_reaches_the_interface_under_the_expected_names() {
        let mut file = unstaged_only("a", ChangeKind::Untracked);
        file.old_path = Some("b".into());
        assert_eq!(
            serde_json::to_string(&file).expect("json"),
            r#"{"path":"a","oldPath":"b","kind":"untracked","staged":null,"unstaged":{"added":null,"removed":null}}"#
        );
    }

    #[test]
    fn a_folder_outside_git_has_no_status() {
        assert_eq!(status(&empty_dir("plain")), Ok(None));
    }

    #[test]
    fn a_folder_inside_the_repository_says_where_it_is() {
        let dir = init("prefix");
        write(&dir, "app/a.txt", "a\n");
        assert_eq!(read_status(&dir).prefix, "");
        let found = read_status(&dir.join("app"));
        assert_eq!(found.prefix, "app/");
        assert_eq!(found.files[0].path, "app/a.txt");
    }

    #[test]
    fn a_new_repository_names_its_branch_and_untracked_files() {
        let dir = init("unborn");
        write(&dir, "new dir/año \"x\".txt", "one\ntwo");
        let found = read_status(&dir);
        assert_eq!(found.branch, "main");
        assert_eq!((found.upstream, found.ahead, found.behind), (None, 0, 0));
        assert_eq!(found.files.len(), 1);
        assert_eq!(found.files[0].path, "new dir/año \"x\".txt");
        assert_eq!(found.files[0].kind, ChangeKind::Untracked);
        assert_eq!(found.files[0].unstaged, lines(2, 0));
        assert_eq!(found.files[0].staged, None);
    }

    #[test]
    fn staged_and_unstaged_changes_are_counted_apart() {
        let dir = init("changes");
        write(&dir, "both.txt", "a\nb\n");
        write(&dir, "gone.txt", "a\n");
        write(&dir, "old name.txt", "1\n2\n3\n4\n5\n");
        commit_all(&dir);
        write(&dir, "both.txt", "a\nb\nc\n");
        run(&dir, &["add", "both.txt"]);
        write(&dir, "both.txt", "c\n");
        fs::remove_file(dir.join("gone.txt")).expect("remove");
        run(&dir, &["mv", "old name.txt", "new name.txt"]);

        let found = read_status(&dir);
        let summary: Vec<_> = found
            .files
            .iter()
            .map(|file| (file.path.as_str(), file.kind, file.staged, file.unstaged))
            .collect();

        assert_eq!(
            summary,
            [
                ("both.txt", ChangeKind::Modified, lines(1, 0), lines(0, 2)),
                ("gone.txt", ChangeKind::Deleted, None, lines(0, 1)),
                ("new name.txt", ChangeKind::Renamed, lines(0, 0), None),
            ]
        );
        assert_eq!(found.files[2].old_path.as_deref(), Some("old name.txt"));
    }

    #[test]
    fn binary_and_oversized_files_have_no_line_counts() {
        let dir = init("binary");
        write(&dir, "tracked.bin", "a\0b");
        commit_all(&dir);
        write(&dir, "tracked.bin", "a\0c");
        write(&dir, "fresh.bin", "\0");
        write(&dir, "huge.txt", &"x\n".repeat(600_000));
        let found = read_status(&dir);
        assert_eq!(found.files.len(), 3);
        for file in &found.files {
            assert_eq!(file.unstaged, BINARY, "{}", file.path);
        }
    }

    #[test]
    fn commits_ahead_and_behind_are_counted_against_the_upstream() {
        let remote = empty_dir("remote");
        run(&remote, &["init", "-q", "--bare", "-b", "main"]);
        let dir = init("tracking");
        write(&dir, "a", "a\n");
        commit_all(&dir);
        run(
            &dir,
            &["remote", "add", "origin", remote.to_str().expect("utf-8")],
        );
        run(&dir, &["push", "-q", "-u", "origin", "main"]);
        write(&dir, "b", "b\n");
        commit_all(&dir);
        let found = read_status(&dir);
        assert_eq!(found.upstream.as_deref(), Some("origin/main"));
        assert_eq!((found.ahead, found.behind), (1, 0));

        run(&dir, &["push", "-q"]);
        run(&dir, &["reset", "-q", "--hard", "HEAD~1"]);
        let found = read_status(&dir);
        assert_eq!((found.ahead, found.behind), (0, 1));
    }

    #[test]
    fn a_detached_head_is_named_by_its_short_commit() {
        let dir = init("detached");
        write(&dir, "a", "a\n");
        commit_all(&dir);
        run(&dir, &["checkout", "-q", "--detach"]);
        let branch = read_status(&dir).branch;
        assert!(
            branch.len() == 7 && branch.chars().all(|c| c.is_ascii_hexdigit()),
            "{branch}"
        );
    }

    #[test]
    fn a_merge_conflict_is_reported() {
        let dir = init("conflict");
        write(&dir, "a", "base\n");
        commit_all(&dir);
        run(&dir, &["switch", "-q", "-c", "other"]);
        write(&dir, "a", "theirs\n");
        commit_all(&dir);
        run(&dir, &["switch", "-q", "main"]);
        write(&dir, "a", "ours\n");
        commit_all(&dir);
        let merge = git_command(&dir)
            .args(["merge", "other"])
            .output()
            .expect("git");
        assert!(!merge.status.success());
        assert_eq!(read_status(&dir).files[0].kind, ChangeKind::Conflicted);
    }

    #[test]
    fn each_side_of_a_file_has_its_own_diff() {
        let dir = init("diff");
        write(&dir, "sub/a*.txt", "base\n");
        write(&dir, "sub/ab.txt", "other\n");
        commit_all(&dir);
        write(&dir, "sub/a*.txt", "one\nstaged\n");
        run(&dir, &["add", "-A"]);
        write(&dir, "sub/a*.txt", "one\nstaged\nunstaged\n");
        write(&dir, "sub/ab.txt", "changed\n");

        // Asked from a subfolder, and with a name that is also a glob.
        let staged = diff(&dir.join("sub"), "sub/a*.txt", true).expect("staged");
        let unstaged = diff(&dir.join("sub"), "sub/a*.txt", false).expect("unstaged");

        assert!(
            staged.contains("\n+staged\n") && !staged.contains("unstaged"),
            "{staged}"
        );
        assert!(
            unstaged.contains("\n+unstaged\n") && !unstaged.contains("changed"),
            "{unstaged}"
        );
    }

    #[test]
    fn untracked_and_renamed_files_have_a_diff() {
        let dir = init("diff-new");
        write(&dir, "before", "1\n2\n3\n");
        commit_all(&dir);
        run(&dir, &["mv", "before", "after"]);
        write(&dir, "-fresh", "hello\n");

        let renamed = diff(&dir, "after", true).expect("renamed");
        let fresh = diff(&dir, "-fresh", false).expect("untracked");

        assert!(renamed.contains("rename from before"), "{renamed}");
        assert!(fresh.contains("\n+hello\n"), "{fresh}");
    }

    #[test]
    fn a_very_large_diff_is_cut_with_a_notice() {
        let dir = init("diff-large");
        write(&dir, "big", &"line of text\n".repeat(300_000));
        let cut = diff(&dir, "big", false).expect("diff");
        assert!(cut.len() < DIFF_LIMIT + 100, "{}", cut.len());
        assert!(
            cut.ends_with("\n… diff cut at 2 MiB\n"),
            "{}",
            &cut[cut.len() - 80..]
        );
    }

    fn current(dir: &Path) -> String {
        branches(dir).expect("branches").current
    }

    /// A repository on `main` with one commit, holding `a` with "base".
    pub(crate) fn committed(name: &str) -> PathBuf {
        let dir = init(name);
        write(&dir, "a", "base\n");
        commit_all(&dir);
        dir
    }

    /// Adds `origin/topic` and `origin/HEAD` as a fetch would have left them.
    fn with_remote(dir: &Path) {
        run(dir, &["remote", "add", "origin", "/nowhere"]);
        run(dir, &["update-ref", "refs/remotes/origin/topic", "HEAD"]);
        run(dir, &["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/topic"]);
    }

    #[test]
    fn branches_are_listed_by_origin_without_the_remote_head() {
        let dir = committed("branches");
        with_remote(&dir);
        run(&dir, &["branch", "feature/x"]);

        let list = branches(&dir).expect("branches");

        assert_eq!(list.current, "main");
        assert_eq!(list.local, ["feature/x", "main"]);
        assert_eq!(list.remote, ["origin/topic"]);
    }

    #[test]
    fn branches_say_their_last_commit_and_which_one_is_the_default() {
        let dir = committed("branch-dates");
        run(&dir, &["branch", "feature/x"]);
        let list = branches(&dir).expect("branches");
        assert_eq!(list.default_branch.as_deref(), Some("main"));
        assert!(list.updated["main"] > 0);
        assert_eq!(list.updated["main"], list.updated["feature/x"]);

        with_remote(&dir);
        assert_eq!(branches(&dir).expect("branches").default_branch.as_deref(), Some("topic"));
    }

    #[test]
    fn the_recent_branches_are_the_ones_switched_to_latest_first_and_still_there() {
        let dir = committed("branch-recent");
        assert_eq!(branches(&dir).expect("branches").recent, Vec::<String>::new());
        for name in ["a1", "a2", "a3", "a4", "a5", "a6", "gone"] {
            run(&dir, &["switch", "-q", "-c", name]);
        }
        run(&dir, &["switch", "-q", "a2"]);
        run(&dir, &["branch", "-q", "-D", "gone"]);

        assert_eq!(branches(&dir).expect("branches").recent, ["a2", "a6", "a5", "a4", "a3"]);
    }

    #[test]
    fn a_repository_without_commits_or_a_main_branch_has_neither_default_nor_recent() {
        let dir = init("branch-unborn");
        run(&dir, &["symbolic-ref", "HEAD", "refs/heads/dev"]);
        write(&dir, "a", "a\n");
        commit_all(&dir);
        let list = branches(&dir).expect("branches");
        assert_eq!((list.default_branch, list.recent), (None, Vec::new()));
    }

    #[test]
    fn a_detached_head_is_shown_by_its_short_commit() {
        let dir = committed("detached-branches");
        run(&dir, &["switch", "-q", "--detach"]);

        assert_eq!(current(&dir).len(), 7);
    }

    #[test]
    fn switching_keeps_local_changes() {
        let dir = committed("switch-keeps");
        run(&dir, &["branch", "other"]);
        write(&dir, "a", "edited\n");

        checkout(&dir, "other", false, false).expect("switch");

        assert_eq!(current(&dir), "other");
        assert_eq!(fs::read_to_string(dir.join("a")).expect("a"), "edited\n");
    }

    #[test]
    fn a_switch_that_would_overwrite_changes_is_refused() {
        let dir = committed("switch-refused");
        run(&dir, &["switch", "-q", "-c", "other"]);
        write(&dir, "a", "theirs\n");
        commit_all(&dir);
        run(&dir, &["switch", "-q", "main"]);
        write(&dir, "a", "mine\n");

        let error = checkout(&dir, "other", false, false).expect_err("refused");

        assert!(error.contains("overwritten"), "{error}");
        assert_eq!(current(&dir), "main");
        assert_eq!(fs::read_to_string(dir.join("a")).expect("a"), "mine\n");
    }

    #[test]
    fn leaving_changes_puts_them_aside_on_the_branch_they_were_made_on() {
        let dir = committed("leave-changes");
        run(&dir, &["branch", "other"]);
        write(&dir, "a", "edited\n");
        write(&dir, "new", "untracked\n");

        checkout(&dir, "other", false, true).expect("switch");

        assert_eq!(current(&dir), "other");
        assert_eq!(fs::read_to_string(dir.join("a")).expect("a"), "base\n");
        assert!(!dir.join("new").exists());
        assert_eq!(stashed(&dir).expect("count"), 0, "not on main any more");

        checkout(&dir, "main", false, false).expect("back");
        assert_eq!(stashed(&dir).expect("count"), 2);

        restore_stash(&dir).expect("restore");
        assert_eq!(fs::read_to_string(dir.join("a")).expect("a"), "edited\n");
        assert_eq!(fs::read_to_string(dir.join("new")).expect("new"), "untracked\n");
        assert_eq!(stashed(&dir).expect("count"), 0);
    }

    #[test]
    fn a_refused_switch_gives_the_left_changes_back() {
        let dir = committed("leave-refused");
        write(&dir, "a", "mine\n");

        let error = checkout(&dir, "missing", false, true).expect_err("refused");

        assert!(!error.is_empty());
        assert_eq!(fs::read_to_string(dir.join("a")).expect("a"), "mine\n");
        assert_eq!(stashed(&dir).expect("count"), 0);
    }

    #[test]
    fn restoring_keeps_what_was_staged() {
        let dir = committed("leave-staged");
        run(&dir, &["branch", "other"]);
        write(&dir, "a", "edited\n");
        run(&dir, &["add", "a"]);
        checkout(&dir, "other", false, true).expect("switch");
        checkout(&dir, "main", false, false).expect("back");

        restore_stash(&dir).expect("restore");

        let file = read_status(&dir).files.into_iter().find(|file| file.path == "a").expect("a");
        assert!(file.staged.is_some(), "still staged");
        assert!(file.unstaged.is_none(), "not also unstaged");
    }

    #[test]
    fn a_switch_refused_after_the_changes_were_put_aside_gives_them_back() {
        let dir = committed("leave-worktree");
        run(&dir, &["branch", "other"]);
        let elsewhere = empty_dir("leave-worktree-other").join("tree");
        run(&dir, &["worktree", "add", "-q", elsewhere.to_str().expect("path"), "other"]);
        write(&dir, "a", "mine\n");
        write(&dir, "new", "untracked\n");

        let error = checkout(&dir, "other", false, true).expect_err("in use elsewhere");

        assert!(!error.is_empty());
        assert_eq!(current(&dir), "main");
        assert_eq!(fs::read_to_string(dir.join("a")).expect("a"), "mine\n");
        assert_eq!(fs::read_to_string(dir.join("new")).expect("new"), "untracked\n");
        assert_eq!(stashed(&dir).expect("count"), 0);
    }

    #[test]
    fn another_branchs_stash_is_not_offered_here() {
        let dir = committed("leave-other");
        run(&dir, &["branch", "other"]);
        write(&dir, "a", "edited\n");
        checkout(&dir, "other", false, true).expect("switch");

        let error = restore_stash(&dir).expect_err("nothing here");

        assert!(error.contains("nothing"), "{error}");
    }

    fn local_branches(dir: &Path) -> Vec<String> {
        branches(dir).expect("branches").local
    }

    #[test]
    fn a_merged_branch_is_deleted() {
        let dir = committed("delete-merged");
        run(&dir, &["branch", "done"]);

        assert_eq!(delete_branch(&dir, "done", false), Ok(true));

        assert_eq!(local_branches(&dir), ["main"]);
    }

    #[test]
    fn a_branch_with_commits_of_its_own_goes_only_when_forced() {
        let dir = committed("delete-unmerged");
        run(&dir, &["switch", "-q", "-c", "work"]);
        write(&dir, "b", "b\n");
        commit_all(&dir);
        run(&dir, &["switch", "-q", "main"]);

        assert_eq!(delete_branch(&dir, "work", false), Ok(false));
        assert_eq!(local_branches(&dir), ["main", "work"]);

        assert_eq!(delete_branch(&dir, "work", true), Ok(true));
        assert_eq!(local_branches(&dir), ["main"]);
    }

    /// A branch `work` with a commit of its own, seen from `main`.
    fn with_work(name: &str) -> PathBuf {
        let dir = committed(name);
        run(&dir, &["switch", "-q", "-c", "work"]);
        write(&dir, "b", "b\n");
        commit_all(&dir);
        run(&dir, &["switch", "-q", "main"]);
        dir
    }

    #[test]
    fn a_branch_ahead_of_its_upstream_is_asked_about_even_if_merged_here() {
        let dir = with_work("delete-ahead");
        run(&dir, &["update-ref", "refs/remotes/origin/work", "main"]);
        run(&dir, &["config", "remote.origin.url", "."]);
        run(&dir, &["config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"]);
        run(&dir, &["branch", "-q", "--set-upstream-to=origin/work", "work"]);
        run(&dir, &["merge", "-q", "work"]);

        assert_eq!(delete_branch(&dir, "work", false), Ok(false));
        assert_eq!(delete_branch(&dir, "work", true), Ok(true));
    }

    #[test]
    fn a_branch_in_use_in_another_worktree_is_refused_at_once() {
        let dir = with_work("delete-worktree");
        let other = empty_dir("delete-worktree-other");
        run(&dir, &["worktree", "add", "-q", other.to_str().expect("utf-8"), "work"]);

        assert!(delete_branch(&dir, "work", false).is_err());
        assert_eq!(local_branches(&dir), ["main", "work"]);
    }

    #[test]
    fn on_a_detached_head_commits_no_other_ref_holds_are_asked_about() {
        let dir = with_work("delete-detached");
        run(&dir, &["switch", "-q", "--detach", "work"]);

        assert_eq!(delete_branch(&dir, "work", false), Ok(false));

        run(&dir, &["tag", "kept", "work"]);
        assert_eq!(delete_branch(&dir, "work", false), Ok(true));
    }

    #[test]
    fn a_branch_with_changes_left_on_it_is_kept() {
        let dir = committed("delete-stash");
        run(&dir, &["switch", "-q", "-c", "work"]);
        write(&dir, "a", "changed\n");
        checkout(&dir, "main", false, true).expect("leave");

        for force in [false, true] {
            let refusal = delete_branch(&dir, "work", force).expect_err("kept");
            assert!(refusal.contains("changes left on it"), "{refusal}");
        }
        assert_eq!(local_branches(&dir), ["main", "work"]);
    }

    #[test]
    fn the_branch_of_a_folder_is_read_on_its_own() {
        let dir = committed("one-branch");
        assert_eq!(branch_of(&dir), Ok("main".to_string()));
        assert!(branch_of(&empty_dir("no-repository")).is_err());
    }

    #[test]
    fn the_branch_in_use_and_what_is_no_branch_are_never_deleted() {
        let dir = committed("delete-refused");
        run(&dir, &["branch", "other"]);

        for name in ["main", "missing", "--all", "-D", "other main"] {
            for force in [false, true] {
                assert!(delete_branch(&dir, name, force).is_err(), "{name:?} {force}");
            }
        }

        assert_eq!(local_branches(&dir), ["main", "other"]);
    }

    #[test]
    fn a_new_branch_is_created_once() {
        let dir = committed("create-branch");

        checkout(&dir, "feature/new", true, false).expect("create");
        assert_eq!(current(&dir), "feature/new");

        let error = checkout(&dir, "main", true, false).expect_err("it exists");
        assert!(error.contains("already exists"), "{error}");
        assert_eq!(current(&dir), "feature/new");
    }

    #[test]
    fn a_name_that_is_not_a_branch_name_never_reaches_switch() {
        let dir = committed("bad-names");
        run(&dir, &["switch", "-q", "-c", "other"]);
        run(&dir, &["switch", "-q", "main"]);

        for name in ["-", "-x", "--force", "--detach", "a..b", "with space", "@{-1}", "@", ""] {
            for create in [false, true] {
                assert!(checkout(&dir, name, create, false).is_err(), "{name:?} {create}");
            }
        }
        assert_eq!(current(&dir), "main");
        assert_eq!(branches(&dir).expect("branches").local, ["main", "other"]);
    }

    #[test]
    fn choosing_a_remote_branch_tracks_it_in_a_local_one() {
        let dir = committed("track-remote");
        with_remote(&dir);

        checkout(&dir, "origin/topic", false, false).expect("track");
        assert_eq!(current(&dir), "topic");
        assert_eq!(read_status(&dir).upstream.as_deref(), Some("origin/topic"));

        run(&dir, &["switch", "-q", "main"]);
        checkout(&dir, "origin/topic", false, false).expect("the local one already exists");
        assert_eq!(current(&dir), "topic");
    }

    #[test]
    fn a_local_name_taken_from_a_remote_branch_is_never_an_option() {
        let dir = committed("option-local");
        run(&dir, &["switch", "-q", "-c", "dev"]);
        run(&dir, &["switch", "-q", "main"]);
        write(&dir, "a", "only on main\n");
        commit_all(&dir);
        run(&dir, &["switch", "-q", "dev"]);
        with_remote(&dir);
        let main = text(&dir, &["rev-parse", "main"]).expect("main");
        run(&dir, &["update-ref", "refs/remotes/origin/-Cmain", "HEAD"]);

        assert!(checkout(&dir, "origin/-Cmain", false, false).is_err(), "no local one");
        run(&dir, &["update-ref", "refs/heads/-Cmain", "HEAD"]);
        assert!(checkout(&dir, "origin/-Cmain", false, false).is_err(), "a local one");

        assert_eq!(text(&dir, &["rev-parse", "main"]).expect("main"), main);
        assert_eq!(current(&dir), "dev");
    }

    #[test]
    fn switching_never_writes_over_an_ignored_file() {
        let dir = committed("ignored-kept");
        with_remote(&dir);
        run(&dir, &["switch", "-q", "-c", "other"]);
        write(&dir, "local.conf", "theirs\n");
        commit_all(&dir);
        run(&dir, &["update-ref", "refs/remotes/origin/settings", "HEAD"]);
        run(&dir, &["switch", "-q", "main"]);
        write(&dir, ".git/info/exclude", "local.conf\n");
        write(&dir, "local.conf", "mine\n");

        for branch in ["other", "origin/settings"] {
            let error = checkout(&dir, branch, false, false).expect_err("refused");
            assert!(error.contains("overwritten"), "{branch}: {error}");
        }
        assert_eq!(current(&dir), "main");
        assert_eq!(fs::read_to_string(dir.join("local.conf")).expect("conf"), "mine\n");
    }

    #[test]
    fn a_local_branch_that_does_not_track_the_chosen_one_is_not_taken_for_it() {
        let dir = committed("unrelated-local");
        with_remote(&dir);
        run(&dir, &["remote", "add", "upstream", "/elsewhere"]);
        run(&dir, &["update-ref", "refs/remotes/upstream/topic", "HEAD"]);
        checkout(&dir, "origin/topic", false, false).expect("track origin");
        run(&dir, &["switch", "-q", "main"]);

        let error = checkout(&dir, "upstream/topic", false, false).expect_err("another one");

        assert!(error.contains("does not track 'upstream/topic'"), "{error}");
        assert_eq!(current(&dir), "main");
    }
}
