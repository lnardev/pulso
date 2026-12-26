//! Commits, pushes, pulls and merges: what changes a repository or reaches its
//! remote. Git is never forced and the user's hooks always run.
use std::collections::{BTreeSet, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use serde::Deserialize;
use tauri::State;

use crate::line_pick::apply_selection;
use crate::git::{diff_head, git_command, has_ref, remote_default, repository, spec, status, text, ChangeKind, ChangedFile};
use crate::process::Running;
use crate::pty::PtyManager;

const NETWORK_TIMEOUT: Duration = Duration::from_secs(120);
/// Long enough for slow hooks, and still not for ever.
const LOCAL_TIMEOUT: Duration = Duration::from_secs(600);
const NO_ORIGIN: &str = "this repository has no remote named 'origin'";
const SHELL_TIMEOUT: Duration = Duration::from_secs(10);
/// Sets the answer apart from what the shell's own files print.
const PATH_MARKER: &str = "PULSO_PATH=";
/// Numbers the temporary indexes, so two commits never share one.
static INDEXES: AtomicU32 = AtomicU32::new(0);
/// How many paths go on one command line.
const PATHS_AT_ONCE: usize = 500;

fn has_conflict_markers(path: &Path) -> bool {
    fs::read(path).is_ok_and(|bytes| {
        bytes
            .split(|byte| *byte == b'\n')
            .any(|line| line.starts_with(b"<<<<<<< "))
    })
}

/// The files with those paths, as the status reports them.
fn chosen<'a>(files: &'a [ChangedFile], paths: &[String]) -> Result<Vec<&'a ChangedFile>, String> {
    let wanted: HashSet<&str> = paths.iter().map(String::as_str).collect();
    let found: Vec<&ChangedFile> = files.iter().filter(|file| wanted.contains(file.path.as_str())).collect();
    let unknown = paths.iter().find(|path| !found.iter().any(|file| file.path == **path));
    match unknown {
        Some(path) => Err(format!("'{path}' has no changes")),
        None => Ok(found),
    }
}

/// The path as the index names it: a repository inside is listed with a slash.
fn indexed_name(path: &str) -> &str {
    path.trim_end_matches('/')
}

/// The name in each `mode hash stage<TAB>path` record of the index.
fn record_path(record: &str) -> &str {
    record.split_once('\t').map_or("", |(_, path)| path)
}

/// A file that goes away with the value.
struct Scratch(PathBuf);

impl Drop for Scratch {
    fn drop(&mut self) {
        // It may never have been written.
        let _ = fs::remove_file(&self.0);
    }
}

/// The PATH of the user's login shell. Hooks call programs that an app opened
/// from the desktop would not find.
pub(crate) fn login_path(shell: &str, running: &Running) -> Option<String> {
    let mut command = Command::new(shell);
    command
        .args(["-l", "-c", r#"printf '\nPULSO_PATH=%s\n' "$PATH""#])
        .stdin(Stdio::null());
    let said = running.run(command, None, SHELL_TIMEOUT).ok()?;
    said.lines()
        .find_map(|line| line.strip_prefix(PATH_MARKER))
        .map(str::to_string)
}

/// A repository being changed, and how its commands run.
pub struct Repo {
    root: PathBuf,
    /// The folder it was opened from, the root or one inside.
    opened: PathBuf,
    running: Running,
    search_path: Option<String>,
    network_timeout: Duration,
}

impl Repo {
    pub fn open(cwd: &Path, running: Running) -> Result<Self, String> {
        let root = repository(cwd)?.ok_or("not a git repository")?;
        Ok(Self {
            root,
            opened: cwd.to_path_buf(),
            running,
            search_path: None,
            network_timeout: NETWORK_TIMEOUT,
        })
    }

    pub(crate) fn opened(&self) -> &Path {
        &self.opened
    }

    /// Nothing it starts, hooks included, has anybody to ask.
    fn command(&self, args: &[&str]) -> Command {
        let mut command = git_command(&self.root);
        command
            .args(args)
            .env("GIT_EDITOR", "true")
            .env("GIT_MERGE_AUTOEDIT", "no")
            .env("SSH_ASKPASS_REQUIRE", "force")
            .env("SSH_ASKPASS", "false");
        // Reading output needs the C locale; hooks need the user's own.
        match std::env::var_os("LC_ALL") {
            Some(locale) => command.env("LC_ALL", locale),
            None => command.env_remove("LC_ALL"),
        };
        if let Some(path) = &self.search_path {
            command.env("PATH", path);
        }
        command
    }

    pub(crate) fn local(&self, args: &[&str], input: Option<String>) -> Result<String, String> {
        let input = input.map(String::into_bytes);
        self.running.run(self.command(args), input, LOCAL_TIMEOUT)
    }

    /// Like `local`, on another index than the repository's.
    fn indexed(&self, index: &Path, args: &[&str], input: Option<String>) -> Result<String, String> {
        let mut command = self.command(args);
        command.env("GIT_INDEX_FILE", index);
        self.running.run(command, input.map(String::into_bytes), LOCAL_TIMEOUT)
    }

    fn remote(&self, args: &[&str]) -> Result<String, String> {
        self.running.run(self.command(args), None, self.network_timeout)
    }

    /// Whether the current branch is set to follow another, even a deleted one.
    fn has_upstream(&self) -> bool {
        let Ok(head) = text(&self.root, &["symbolic-ref", "--quiet", "HEAD"]) else {
            return false;
        };
        text(&self.root, &["for-each-ref", "--format=%(upstream)", head.trim_end()])
            .is_ok_and(|upstream| !upstream.trim().is_empty())
    }

    fn require_origin(&self) -> Result<(), String> {
        text(&self.root, &["remote", "get-url", "origin"])
            .map(drop)
            .map_err(|_| NO_ORIGIN.to_string())
    }

    fn resolves(&self, name: &str) -> bool {
        text(&self.root, &["rev-parse", "--quiet", "--verify", name]).is_ok()
    }

    /// Whether the file is still there to be staged; a folder is not the file
    /// that had its name, unless it is a repository of its own.
    fn is_on_disk(&self, path: &str) -> bool {
        let found = self.root.join(path);
        found.symlink_metadata().is_ok_and(|meta| !meta.is_dir() || found.join(".git").exists())
    }

    /// Changes the entries of `paths`, taken exactly as written.
    fn update_index(&self, index: Option<&Path>, how: &str, paths: &[&str]) -> Result<(), String> {
        if paths.is_empty() {
            return Ok(());
        }
        // Through stdin, so that any number of files fits.
        let args = ["update-index", how, "-z", "--stdin"];
        let input = Some(paths.iter().map(|path| format!("{path}\0")).collect());
        match index {
            Some(index) => self.indexed(index, &args, input),
            None => self.local(&args, input),
        }
        .map(drop)
    }

    /// Stages the working tree side of the files, by exact path: nothing else
    /// comes along, and ignore rules do not hide a tracked file. What is fully
    /// staged is left alone, so `git rm --cached` is not undone.
    fn stage(&self, files: &[&ChangedFile]) -> Result<(), String> {
        let (present, gone): (Vec<&str>, Vec<&str>) = files
            .iter()
            .filter(|file| file.unstaged.is_some())
            .map(|file| indexed_name(&file.path))
            .partition(|path| self.is_on_disk(path));
        // Removals first: a file may have become a folder, or the other way round.
        self.update_index(None, "--force-remove", &gone)?;
        self.update_index(None, "--add", &present)
    }

    /// Whether git itself merged the file line by line, so that editing its text
    /// is a way to resolve it: both sides have it, as text.
    fn merges_by_lines(&self, path: &str) -> bool {
        let stages = text(&self.root, &["ls-files", "-u", "-z", "--", &spec(path)]).unwrap_or_default();
        let has = |stage: &str| {
            stages.split_terminator('\0').any(|record| {
                record.starts_with("100") && record.split_once('\t').is_some_and(|(entry, _)| entry.ends_with(stage))
            })
        };
        let attribute = text(&self.root, &["check-attr", "-z", "merge", "--", path]).unwrap_or_default();
        let kept_whole = matches!(attribute.split('\0').nth(2), Some("unset" | "binary"));
        let file = self.root.join(path);
        let is_text = file.symlink_metadata().is_ok_and(|meta| meta.is_file())
            && fs::read(&file).is_ok_and(|bytes| !bytes.contains(&0));
        has(" 2") && has(" 3") && !kept_whole && is_text
    }

    /// A file in conflict is only taken once its markers are gone, and only if it
    /// had markers to remove: anything else would silently keep one side.
    fn require_resolved(&self, files: &[&ChangedFile]) -> Result<(), String> {
        for file in files.iter().filter(|file| file.kind == ChangeKind::Conflicted) {
            if !self.merges_by_lines(&file.path) {
                return Err(format!("'{}' is in conflict: resolve it and git add it first", file.path));
            }
            if has_conflict_markers(&self.root.join(&file.path)) {
                return Err(format!("'{}' still has conflict markers", file.path));
            }
        }
        Ok(())
    }

    /// Commits from an index of its own, holding `HEAD` plus the chosen entries,
    /// so that what else is staged stays out of the commit and in the index.
    fn commit_apart(&self, chosen: &[&ChangedFile], picks: &[Pick], message: &str) -> Result<String, String> {
        let name = format!("pulso-index-{}-{}", std::process::id(), INDEXES.fetch_add(1, Ordering::Relaxed));
        let path = text(&self.root, &["rev-parse", "--git-path", &name])?;
        let index = Scratch(self.root.join(path.trim_end()));
        let base = if self.resolves("HEAD") { "HEAD" } else { "--empty" };
        self.indexed(&index.0, &["read-tree", base], None)?;
        self.copy_entries(&index.0, chosen)?;
        for pick in picks {
            let blob = self.local(&["hash-object", "-w", "--stdin"], Some(pick.content.clone()))?;
            let entry = format!("{},{},{}", pick.mode, blob.trim_end(), pick.path);
            self.indexed(&index.0, &["update-index", "--add", "--cacheinfo", &entry], None)?;
        }
        self.indexed(&index.0, &["commit", "-F", "-"], Some(message.to_string()))
    }

    /// Makes `index` hold, for each chosen file, what the real index holds.
    fn copy_entries(&self, index: &Path, chosen: &[&ChangedFile]) -> Result<(), String> {
        let listing = text(&self.root, &["ls-files", "-s", "-z"])?;
        let held: HashSet<&str> = listing.split_terminator('\0').map(record_path).collect();
        let wanted: HashSet<&str> = chosen.iter().map(|file| indexed_name(&file.path)).collect();
        // The old name of a rename goes too, unless git still has a file there.
        let gone: Vec<&str> = chosen
            .iter()
            .flat_map(|file| std::iter::once(&file.path).chain(&file.old_path))
            .map(|path| indexed_name(path))
            .filter(|path| !held.contains(path))
            .collect();
        self.update_index(Some(index), "--force-remove", &gone)?;
        let entries: String = listing
            .split_terminator('\0')
            .filter(|record| wanted.contains(record_path(record)))
            .map(|record| format!("{record}\0"))
            .collect();
        self.indexed(index, &["update-index", "-z", "--index-info"], Some(entries)).map(drop)
    }

    /// The content a file of `partial` has in the commit: the last commit's, with only the
    /// chosen changes of its diff. Refused unless the file is still as the diff showed it.
    fn pick(&self, partial: &PartialFile) -> Result<Pick, String> {
        let name = &partial.path;
        let fresh = diff_head(&self.root, name)?;
        if fresh != partial.diff {
            return Err(format!("'{name}' changed since its lines were chosen: look at it again"));
        }
        if fresh.contains("\nBinary files ") || fresh.ends_with("diff cut at 2 MiB\n") {
            return Err(format!("the lines of '{name}' cannot be chosen: it is binary or too large"));
        }
        let listed = text(&self.root, &["ls-tree", "-z", "HEAD", "--", name])?;
        let mode = listed.split(' ').next().filter(|mode| ["100644", "100755"].contains(mode));
        let mode = mode.ok_or_else(|| format!("'{name}' is not a plain file of the last commit"))?;
        let held = git_command(&self.root).args(["cat-file", "blob", &format!("HEAD:{name}")]).output().map_err(|error| error.to_string())?;
        let old = String::from_utf8(held.stdout).map_err(|_| format!("the lines of '{name}' cannot be chosen: it is not UTF-8 text"))?;
        let skipped: HashSet<u32> = partial.skipped.iter().copied().collect();
        let content = apply_selection(&old, &fresh, &skipped)?;
        Ok(Pick { path: name.clone(), mode: mode.to_string(), content })
    }

    /// Commits the chosen files; those named in `partial` with only the changes picked in
    /// them. What was left out stays in the working tree as changes not yet staged.
    pub fn commit_picking(&self, paths: &[String], partial: &[PartialFile], message: &str) -> Result<String, String> {
        if paths.is_empty() || message.trim().is_empty() {
            return Err("choose files and write a message".to_string());
        }
        let files = status(&self.root)?.ok_or("not a git repository")?.files;
        let chosen = chosen(&files, paths)?;
        self.require_resolved(&chosen)?;
        let picked: HashSet<&str> = partial.iter().map(|file| file.path.as_str()).collect();
        if let Some(name) = picked.iter().find(|name| !chosen.iter().any(|file| file.path == **name && file.kind == ChangeKind::Modified)) {
            return Err(format!("the lines of '{name}' cannot be chosen: it is not a changed file of the commit"));
        }
        // With both sides the index may hold a version found nowhere else, which the commit would drop.
        if let Some(file) = chosen.iter().find(|file| picked.contains(file.path.as_str()) && file.staged.is_some() && file.unstaged.is_some()) {
            return Err(format!("'{}' has staged and unstaged changes: stage or unstage it first", file.path));
        }
        let picks = partial.iter().map(|file| self.pick(file)).collect::<Result<Vec<_>, _>>()?;
        let whole: Vec<&ChangedFile> = chosen.iter().copied().filter(|file| !picked.contains(file.path.as_str())).collect();
        let taken: HashSet<&str> = chosen.iter().map(|file| file.path.as_str()).collect();
        let apart = !picks.is_empty() || files.iter().any(|file| file.staged.is_some() && !taken.contains(file.path.as_str()));
        // Git cannot conclude these with part of what they staged.
        if apart && ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"].iter().any(|head| self.resolves(head)) {
            return Err("a merge, cherry-pick or revert is under way: tick every staged file to commit it".to_string());
        }
        self.stage(&whole)?;
        if !apart {
            return self.local(&["commit", "-F", "-"], Some(message.to_string()));
        }
        let committed = self.commit_apart(&whole, &picks, message)?;
        // The index still holds what it held before: bring it to the commit, so that what was
        // not picked shows as a change that is not staged.
        let names: Vec<String> = picks.iter().map(|pick| spec(&pick.path)).collect();
        // The commit is made by now: a failure here is told, not turned into a failed commit.
        match self.in_batches(&["reset", "-q", "--"], &names) {
            Ok(()) => Ok(committed),
            Err(error) => Ok(format!("{committed}\nthe index could not be brought up to date: {error}")),
        }
    }

    /// Stages the working tree side of the chosen files, and only them.
    pub fn stage_paths(&self, paths: &[String]) -> Result<(), String> {
        let files = status(&self.root)?.ok_or("not a git repository")?.files;
        let chosen = chosen(&files, paths)?;
        self.require_resolved(&chosen)?;
        self.stage(&chosen)
    }

    /// Takes the chosen files out of the index, back to what `HEAD` has. The
    /// working tree is not touched.
    pub fn unstage(&self, paths: &[String]) -> Result<(), String> {
        let files = status(&self.root)?.ok_or("not a git repository")?.files;
        let chosen = chosen(&files, paths)?;
        let names: Vec<String> = chosen
            .iter()
            .filter(|file| file.staged.is_some())
            .flat_map(|file| std::iter::once(&file.path).chain(&file.old_path))
            .map(|path| spec(indexed_name(path)))
            .collect();
        // Before the first commit there is no `HEAD` to go back to.
        let base: &[&str] = if self.resolves("HEAD") {
            &["reset", "-q", "--"]
        } else {
            &["rm", "--cached", "-r", "-q", "--ignore-unmatch", "--"]
        };
        self.in_batches(base, &names)
    }

    /// Throws away the unstaged changes of the chosen files: tracked ones go back
    /// to the index, new ones are handed to `remove`. What is staged stays.
    pub fn discard(&self, paths: &[String], remove: &dyn Fn(&Path) -> Result<(), String>) -> Result<(), String> {
        let files = status(&self.root)?.ok_or("not a git repository")?.files;
        let chosen = chosen(&files, paths)?;
        if let Some(file) = chosen.iter().find(|file| file.kind == ChangeKind::Conflicted) {
            return Err(format!("'{}' is in conflict: resolve it first", file.path));
        }
        let (new, tracked): (Vec<&ChangedFile>, Vec<&ChangedFile>) =
            chosen.into_iter().filter(|file| file.unstaged.is_some()).partition(|file| file.kind == ChangeKind::Untracked);
        let names: Vec<String> = tracked.iter().map(|file| spec(indexed_name(&file.path))).collect();
        self.in_batches(&["restore", "--worktree", "--"], &names)?;
        for file in new {
            let found = self.root.join(&file.path);
            // A repository of its own is not a file to throw away.
            if found.symlink_metadata().is_ok_and(|meta| meta.is_dir()) {
                return Err(format!("'{}' is a folder of its own: remove it yourself", file.path));
            }
            remove(&found)?;
        }
        Ok(())
    }

    /// Runs `base` once for each batch of `names`, so that any number of files fits.
    fn in_batches(&self, base: &[&str], names: &[String]) -> Result<(), String> {
        for batch in names.chunks(PATHS_AT_ONCE) {
            let mut args = base.to_vec();
            args.extend(batch.iter().map(String::as_str));
            self.local(&args, None)?;
        }
        Ok(())
    }

    /// Pushes to the upstream, or publishes the branch on `origin` the first time.
    pub fn push(&self) -> Result<String, String> {
        if self.has_upstream() {
            return self.remote(&["push"]);
        }
        self.require_origin()?;
        self.remote(&["push", "-u", "origin", "HEAD"])
    }

    /// The paths that bringing `source` in would write. A merge writes what their
    /// side changed; a rebase checks theirs out and then replays our commits.
    fn written_by(&self, source: &str, rebasing: bool) -> Result<String, String> {
        const NAMES: [&str; 3] = ["--name-only", "--no-renames", "-z"];
        let (mine, both) = (format!("{source}..HEAD"), format!("HEAD...{source}"));
        let diff = |filter: &str, range: &[&str]| {
            text(&self.root, &[&["diff"], &NAMES[..], &[filter], range].concat())
        };
        if !rebasing {
            return diff("--diff-filter=AMT", &[&both]);
        }
        let replayed = [&["log", "--format=", "--diff-filter=d"], &NAMES[..], &[&mine]].concat();
        Ok(diff("--diff-filter=d", &["HEAD", source])? + &text(&self.root, &replayed)?)
    }

    /// Git spares an ignored file only when it can fast-forward: any other merge
    /// writes over it, and no commit holds it to get it back from.
    fn spare_local_files(&self, source: &str, rebasing: bool) -> Result<(), String> {
        // Nothing comes in, so nothing is written.
        if text(&self.root, &["merge-base", "--is-ancestor", source, "HEAD"]).is_ok() {
            return Ok(());
        }
        let written = self.written_by(source, rebasing)?;
        let mut candidates = BTreeSet::new();
        for path in written.split('\0').map(|path| path.trim_start_matches('\n')).filter(|path| !path.is_empty()) {
            candidates.insert(path);
            // A file standing where a folder has to be would be replaced too.
            let folders = path.match_indices('/').map(|(end, _)| &path[..end]);
            candidates.extend(folders.filter(|folder| {
                self.root.join(folder).symlink_metadata().is_ok_and(|meta| !meta.is_dir())
            }));
        }
        match self.first_untracked(&candidates)? {
            Some(path) => Err(format!("'{path}' is not in git and would be written over; move it first")),
            None => Ok(()),
        }
    }

    /// The first file at those paths that git does not hold, ignored ones included.
    fn first_untracked(&self, paths: &BTreeSet<&str>) -> Result<Option<String>, String> {
        let ignores_case = text(&self.root, &["config", "--bool", "core.ignorecase"])
            .is_ok_and(|value| value.trim() == "true");
        let magic = if ignores_case { "top,literal,icase" } else { "top,literal" };
        let specs: Vec<String> = paths.iter().map(|path| format!(":({magic}){path}")).collect();
        for some in specs.chunks(PATHS_AT_ONCE) {
            let mut args = vec!["ls-files", "--others", "-z", "--"];
            args.extend(some.iter().map(String::as_str));
            if let Some(path) = text(&self.root, &args)?.split_terminator('\0').next() {
                return Ok(Some(path.to_string()));
            }
        }
        Ok(None)
    }

    /// Whether a plain `git pull` rebases the current branch.
    fn pull_rebases(&self) -> bool {
        let branch = text(&self.root, &["symbolic-ref", "--quiet", "--short", "HEAD"]);
        let value = |key: &str| text(&self.root, &["config", "--get", key]).ok();
        let set = branch
            .ok()
            .and_then(|branch| value(&format!("branch.{}.rebase", branch.trim_end())))
            .or_else(|| value("pull.rebase"));
        set.is_some_and(|set| !matches!(set.trim(), "" | "false" | "no" | "off" | "0"))
    }

    /// Fetches first, to see what the pull would bring.
    fn pull_with(&self, args: &[&str], rebasing: bool) -> Result<String, String> {
        self.remote(&["fetch"])?;
        self.spare_local_files("@{u}", rebasing)?;
        self.remote(args)
    }

    pub fn pull(&self) -> Result<String, String> {
        if !self.has_upstream() {
            self.require_origin()?;
            // Git says what is missing to pull.
            return self.remote(&["pull"]);
        }
        self.pull_with(&["pull"], self.pull_rebases())
    }

    /// Reads what `origin` has now, forgetting its branches that are gone. Nothing
    /// local changes but the remote branches git keeps.
    pub fn fetch(&self) -> Result<String, String> {
        self.require_origin()?;
        self.remote(&["fetch", "--prune", "origin"])
    }

    /// Puts the local commits on top of the upstream, keeping their merges, and
    /// pushes. A branch without one has nothing to pull yet.
    pub fn pull_and_push(&self) -> Result<String, String> {
        let pulled = if self.has_upstream() {
            self.pull_with(&["pull", "--rebase=merges"], true)?
        } else {
            String::new()
        };
        let pushed = self.push()?;
        Ok(format!("{pulled}\n{pushed}").trim().to_string())
    }

    fn merge(&self, source: &str) -> Result<String, String> {
        self.spare_local_files(source, false)?;
        self.local(&["merge", "--no-edit", source], None)
    }

    /// Goes back to how the branch was before the merge under way.
    pub fn abort_merge(&self) -> Result<String, String> {
        self.local(&["merge", "--abort"], None)
    }

    /// The branch `origin` calls its default, else `main` or `master`.
    pub(crate) fn base_branch(&self) -> Result<String, String> {
        remote_default(&self.root).ok_or_else(|| "cannot tell which branch of 'origin' is the main one".to_string())
    }

    /// Merges what the main branch of `origin` has now into the current one.
    pub fn update_from_main(&self) -> Result<String, String> {
        self.require_origin()?;
        let base = self.base_branch()?;
        // A full name, which git can read neither as an option nor as a forced update.
        self.remote(&["fetch", "origin", &format!("refs/heads/{base}")])?;
        self.merge(&format!("refs/remotes/origin/{base}"))
    }

    /// Merges a local or remote branch into the current one.
    pub fn merge_locally(&self, branch: &str) -> Result<String, String> {
        let source = ["refs/heads/", "refs/remotes/"]
            .into_iter()
            .map(|prefix| format!("{prefix}{branch}"))
            .find(|name| has_ref(&self.root, name).unwrap_or(false))
            .ok_or_else(|| format!("there is no branch '{branch}'"))?;
        self.merge(&source)
    }
}

/// When the repository last read its remote, in seconds since the epoch; `None` if it never has.
pub fn last_fetched(cwd: &Path) -> Result<Option<i64>, String> {
    let root = repository(cwd)?.ok_or("not a git repository")?;
    // Git writes this file at each fetch, and it is not in the working tree.
    let name = text(&root, &["rev-parse", "--git-path", "FETCH_HEAD"])?;
    let found = root.join(name.trim_end());
    let Ok(modified) = fs::metadata(found).and_then(|meta| meta.modified()) else {
        return Ok(None);
    };
    Ok(modified.duration_since(std::time::UNIX_EPOCH).ok().and_then(|since| i64::try_from(since.as_secs()).ok()))
}

#[tauri::command(async)]
pub fn git_last_fetched(cwd: String) -> Result<Option<i64>, String> {
    last_fetched(Path::new(&cwd))
}

/// The lines picked in a file: what its diff was when they were chosen, and the changes left out.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PartialFile {
    pub path: String,
    pub diff: String,
    pub skipped: Vec<u32>,
}

/// A file as the commit will hold it.
struct Pick {
    path: String,
    mode: String,
    content: String,
}

/// Actions wait for hooks and for the network, so they run on their own threads.
pub(crate) async fn act<T: Send + 'static>(
    running: State<'_, Running>,
    manager: State<'_, PtyManager>,
    cwd: String,
    action: impl FnOnce(&Repo) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let (running, shell) = (running.inner().clone(), manager.default_shell().to_string());
    tauri::async_runtime::spawn_blocking(move || {
        let search_path = login_path(&shell, &running);
        let mut repo = Repo::open(Path::new(&cwd), running)?;
        repo.search_path = search_path;
        action(&repo)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn git_commit(
    running: State<'_, Running>,
    manager: State<'_, PtyManager>,
    cwd: String,
    paths: Vec<String>,
    message: String,
    partial: Option<Vec<PartialFile>>,
) -> Result<String, String> {
    act(running, manager, cwd, move |repo| repo.commit_picking(&paths, &partial.unwrap_or_default(), &message)).await
}

#[tauri::command]
pub async fn git_push(
    running: State<'_, Running>,
    manager: State<'_, PtyManager>,
    cwd: String,
) -> Result<String, String> {
    act(running, manager, cwd, Repo::push).await
}

#[tauri::command]
pub async fn git_pull(
    running: State<'_, Running>,
    manager: State<'_, PtyManager>,
    cwd: String,
) -> Result<String, String> {
    act(running, manager, cwd, Repo::pull).await
}

#[tauri::command]
pub async fn git_fetch(
    running: State<'_, Running>,
    manager: State<'_, PtyManager>,
    cwd: String,
) -> Result<String, String> {
    act(running, manager, cwd, Repo::fetch).await
}

#[tauri::command]
pub async fn git_pull_and_push(
    running: State<'_, Running>,
    manager: State<'_, PtyManager>,
    cwd: String,
) -> Result<String, String> {
    act(running, manager, cwd, Repo::pull_and_push).await
}

#[tauri::command]
pub async fn git_update_from_main(
    running: State<'_, Running>,
    manager: State<'_, PtyManager>,
    cwd: String,
) -> Result<String, String> {
    act(running, manager, cwd, Repo::update_from_main).await
}

#[tauri::command]
pub async fn git_merge_locally(
    running: State<'_, Running>,
    manager: State<'_, PtyManager>,
    cwd: String,
    source_branch: String,
) -> Result<String, String> {
    act(running, manager, cwd, move |repo| repo.merge_locally(&source_branch)).await
}

#[tauri::command]
pub async fn git_abort_merge(
    running: State<'_, Running>,
    manager: State<'_, PtyManager>,
    cwd: String,
) -> Result<String, String> {
    act(running, manager, cwd, Repo::abort_merge).await
}

#[tauri::command]
pub async fn git_stage(
    running: State<'_, Running>,
    manager: State<'_, PtyManager>,
    cwd: String,
    paths: Vec<String>,
) -> Result<String, String> {
    act(running, manager, cwd, move |repo| repo.stage_paths(&paths).map(|()| String::new())).await
}

#[tauri::command]
pub async fn git_unstage(
    running: State<'_, Running>,
    manager: State<'_, PtyManager>,
    cwd: String,
    paths: Vec<String>,
) -> Result<String, String> {
    act(running, manager, cwd, move |repo| repo.unstage(&paths).map(|()| String::new())).await
}

/// New files go to the trash, so that they can be put back.
#[tauri::command]
pub async fn git_discard(
    running: State<'_, Running>,
    manager: State<'_, PtyManager>,
    cwd: String,
    paths: Vec<String>,
) -> Result<String, String> {
    let to_trash = |entry: &Path| {
        trash::delete(entry).map_err(|error| format!("cannot move {} to the trash: {error}", entry.display()))
    };
    act(running, manager, cwd, move |repo| repo.discard(&paths, &to_trash).map(|()| String::new())).await
}

// These rely on Unix programs and permissions.
#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::git::tests::{commit_all, committed, empty_dir, init, read_status, run, write};
    use std::ffi::OsStr;
    use std::os::unix::fs::PermissionsExt;
    use std::time::Instant;

    fn repo(dir: &Path) -> Repo {
        Repo::open(dir, Running::default()).expect("a repository")
    }

    fn git(dir: &Path, args: &[&str]) -> String {
        text(dir, args).expect("git").trim_end().to_string()
    }

    fn paths(names: &[&str]) -> Vec<String> {
        names.iter().map(|name| name.to_string()).collect()
    }

    /// What the last commit changed, one `letter<TAB>path` per line.
    fn last_changes(dir: &Path) -> String {
        git(dir, &["show", "--name-status", "--no-renames", "--format=", "HEAD"])
    }

    fn pending(dir: &Path) -> Vec<String> {
        read_status(dir).files.into_iter().map(|file| file.path).collect()
    }

    /// A bare remote and a clone-like repository that pushed `main` to it.
    fn published(name: &str) -> (PathBuf, PathBuf) {
        let remote = empty_dir(&format!("{name}-remote"));
        run(&remote, &["init", "-q", "--bare", "-b", "main"]);
        let dir = committed(name);
        run(&dir, &["remote", "add", "origin", remote.to_str().expect("utf-8")]);
        run(&dir, &["push", "-q", "-u", "origin", "main"]);
        (remote, dir)
    }

    /// Someone else pushes a commit adding `file`.
    fn pushed_by_another(remote: &Path, name: &str, file: &str) {
        let dir = empty_dir(name);
        run(&dir, &["clone", "-q", remote.to_str().expect("utf-8"), "."]);
        run(&dir, &["config", "user.name", "Other"]);
        run(&dir, &["config", "user.email", "other@example.com"]);
        write(&dir, file, "theirs\n");
        commit_all(&dir);
        run(&dir, &["push", "-q"]);
    }

    fn hook(dir: &Path, name: &str, script: &str) {
        let path = dir.join(".git/hooks").join(name);
        write(dir, &format!(".git/hooks/{name}"), script);
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).expect("chmod");
    }

    fn forget(path: &Path) -> Result<(), String> {
        std::fs::remove_file(path).map_err(|error| error.to_string())
    }

    #[test]
    fn staging_takes_the_working_tree_side_of_the_chosen_files_only() {
        let dir = committed("act-stage");
        write(&dir, "a", "edited\n");
        write(&dir, "new", "new\n");
        write(&dir, "other", "other\n");

        repo(&dir).stage_paths(&paths(&["a", "new"])).expect("stage");

        assert_eq!(git(&dir, &["diff", "--cached", "--name-only"]), "a\nnew");
        assert_eq!(pending(&dir).len(), 3);
    }

    #[test]
    fn unstaging_puts_the_index_back_to_head_and_keeps_the_work() {
        let dir = committed("act-unstage");
        write(&dir, "a", "edited\n");
        write(&dir, "new", "new\n");
        run(&dir, &["add", "a", "new"]);

        repo(&dir).unstage(&paths(&["a", "new"])).expect("unstage");

        assert_eq!(git(&dir, &["diff", "--cached", "--name-only"]), "");
        assert_eq!(std::fs::read_to_string(dir.join("a")).expect("read"), "edited\n");
        assert!(dir.join("new").exists());
    }

    #[test]
    fn unstaging_works_before_the_first_commit() {
        let dir = init("act-unstage-unborn");
        write(&dir, "first", "one\n");
        run(&dir, &["add", "first"]);

        repo(&dir).unstage(&paths(&["first"])).expect("unstage");

        assert_eq!(git(&dir, &["ls-files"]), "");
        assert!(dir.join("first").exists());
    }

    #[test]
    fn discarding_restores_tracked_files_to_the_index_and_removes_new_ones() {
        let dir = committed("act-discard");
        write(&dir, "a", "edited\n");
        write(&dir, "new", "new\n");
        write(&dir, "keep", "keep\n");

        repo(&dir).discard(&paths(&["a", "new"]), &forget).expect("discard");

        assert_eq!(git(&dir, &["status", "--porcelain"]), "?? keep");
        assert_eq!(std::fs::read_to_string(dir.join("a")).expect("read"), "base\n");
    }

    #[test]
    fn discarding_leaves_what_is_staged_alone() {
        let dir = committed("act-discard-staged");
        write(&dir, "a", "staged\n");
        run(&dir, &["add", "a"]);
        write(&dir, "a", "staged\nand more\n");

        repo(&dir).discard(&paths(&["a"]), &forget).expect("discard");

        assert_eq!(std::fs::read_to_string(dir.join("a")).expect("read"), "staged\n");
        assert_eq!(git(&dir, &["diff", "--cached", "--name-only"]), "a");
    }

    #[test]
    fn a_file_with_nothing_unstaged_is_not_touched_by_a_discard() {
        let dir = committed("act-discard-nothing");
        write(&dir, "a", "staged\n");
        run(&dir, &["add", "a"]);

        repo(&dir).discard(&paths(&["a"]), &forget).expect("discard");

        assert_eq!(std::fs::read_to_string(dir.join("a")).expect("read"), "staged\n");
    }

    #[test]
    fn an_unknown_path_is_refused_and_nothing_is_discarded() {
        let dir = committed("act-discard-conflict");
        write(&dir, "a", "edited\n");
        let result = repo(&dir).discard(&paths(&["a", "nope"]), &forget);
        assert_eq!(result, Err("'nope' has no changes".to_string()));
        assert_eq!(std::fs::read_to_string(dir.join("a")).expect("read"), "edited\n");
    }

    #[test]
    fn only_the_chosen_files_are_committed() {
        let dir = committed("act-chosen");
        write(&dir, "a", "edited\n");
        write(&dir, "staged-before", "kept in the index\n");
        run(&dir, &["add", "staged-before"]);
        write(&dir, "-new*", "new\n");

        repo(&dir).commit_picking(&paths(&["a", "-new*"]), &[], "two files").expect("commit");

        assert_eq!(last_changes(&dir), "A\t-new*\nM\ta");
        assert_eq!(pending(&dir), ["staged-before"]);
    }

    #[test]
    fn a_path_named_twice_brings_no_other_file_along() {
        let dir = committed("act-twice");
        write(&dir, "a", "edited\n");
        write(&dir, "staged-before", "kept in the index\n");
        run(&dir, &["add", "staged-before"]);

        repo(&dir).commit_picking(&paths(&["a", "a"]), &[], "one file").expect("commit");

        assert_eq!(last_changes(&dir), "M\ta");
        assert_eq!(pending(&dir), ["staged-before"]);
    }

    #[test]
    fn renames_and_removals_are_committed_whole() {
        let dir = init("act-moved");
        for file in ["old name", "gone", "removed", "other"] {
            write(&dir, file, &format!("{file}\n"));
        }
        commit_all(&dir);
        run(&dir, &["mv", "old name", "new name"]);
        run(&dir, &["rm", "-q", "gone"]);
        std::fs::remove_file(dir.join("removed")).expect("remove");
        write(&dir, "other", "left alone\n");

        repo(&dir).commit_picking(&paths(&["new name", "gone", "removed"]), &[], "move").expect("commit");

        assert_eq!(last_changes(&dir), "D\tgone\nA\tnew name\nD\told name\nD\tremoved");
        assert_eq!(pending(&dir), ["other"]);
    }

    #[test]
    fn the_first_commit_keeps_the_message_as_written() {
        let dir = init("act-first");
        write(&dir, "folder/a", "a\n");
        let message = "Subject\n\n# not a comment\n$(touch nothing) \"quoted\"";

        repo(&dir).commit_picking(&paths(&["folder/a"]), &[], message).expect("commit");

        assert_eq!(git(&dir, &["log", "-1", "--format=%B"]), message);
    }

    #[test]
    fn nothing_is_committed_without_files_a_message_or_a_change() {
        let dir = committed("act-empty");
        write(&dir, "a", "edited\n");
        let repo = repo(&dir);

        assert!(repo.commit_picking(&[], &[], "message").is_err());
        assert!(repo.commit_picking(&paths(&["a"]), &[], "  \n ").is_err());
        let error = repo.commit_picking(&paths(&["a", "missing"]), &[], "message").expect_err("unknown");

        assert_eq!(error, "'missing' has no changes");
        assert_eq!(git(&dir, &["rev-list", "--count", "HEAD"]), "1");
    }

    #[test]
    fn a_hook_that_rejects_leaves_no_commit() {
        let dir = committed("act-hook");
        hook(&dir, "pre-commit", "#!/bin/sh\necho 'lint failed'\nexit 1\n");
        write(&dir, "a", "edited\n");

        let error = repo(&dir).commit_picking(&paths(&["a"]), &[], "message").expect_err("rejected");

        assert!(error.contains("lint failed"), "{error}");
        assert_eq!(git(&dir, &["rev-list", "--count", "HEAD"]), "1");
    }

    #[test]
    fn a_conflict_is_committed_only_once_its_markers_are_gone() {
        let dir = committed("act-conflict");
        run(&dir, &["switch", "-q", "-c", "other"]);
        write(&dir, "a", "theirs\n");
        commit_all(&dir);
        run(&dir, &["switch", "-q", "main"]);
        write(&dir, "a", "ours\n");
        commit_all(&dir);
        assert!(text(&dir, &["merge", "other"]).is_err());

        let error = repo(&dir).commit_picking(&paths(&["a"]), &[], "merge").expect_err("unresolved");
        assert_eq!(error, "'a' still has conflict markers");

        write(&dir, "a", "both\n");
        repo(&dir).commit_picking(&paths(&["a"]), &[], "merge").expect("commit");
        assert_eq!(git(&dir, &["rev-list", "--merges", "--count", "HEAD"]), "1");
    }

    #[test]
    fn a_merge_under_way_is_told_and_can_be_aborted() {
        let dir = committed("act-abort");
        run(&dir, &["switch", "-q", "-c", "other"]);
        write(&dir, "a", "theirs\n");
        commit_all(&dir);
        run(&dir, &["switch", "-q", "main"]);
        write(&dir, "a", "ours\n");
        commit_all(&dir);
        assert!(!status(&dir).expect("status").expect("repository").merging);
        assert!(text(&dir, &["merge", "other"]).is_err());
        assert!(status(&dir).expect("status").expect("repository").merging);

        repo(&dir).abort_merge().expect("abort");

        let after = status(&dir).expect("status").expect("repository");
        assert!(!after.merging && after.files.is_empty());
        assert_eq!(std::fs::read_to_string(dir.join("a")).expect("read"), "ours\n");
    }

    #[test]
    fn the_first_push_publishes_the_branch() {
        let (remote, dir) = published("act-publish");
        run(&dir, &["switch", "-q", "-c", "topic"]);
        write(&dir, "b", "b\n");
        commit_all(&dir);

        repo(&dir).push().expect("publish");
        assert_eq!(read_status(&dir).upstream.as_deref(), Some("origin/topic"));

        write(&dir, "c", "c\n");
        commit_all(&dir);
        repo(&dir).push().expect("push");
        assert_eq!(git(&remote, &["rev-parse", "topic"]), git(&dir, &["rev-parse", "HEAD"]));
    }

    #[test]
    fn a_push_the_remote_refuses_changes_nothing_there() {
        let (remote, dir) = published("act-rejected");
        pushed_by_another(&remote, "act-rejected-other", "theirs");
        write(&dir, "mine", "mine\n");
        commit_all(&dir);
        let theirs = git(&remote, &["rev-parse", "main"]);

        let error = repo(&dir).push().expect_err("behind");

        assert!(error.contains("rejected"), "{error}");
        assert_eq!(git(&remote, &["rev-parse", "main"]), theirs);
    }

    #[test]
    fn a_repository_without_origin_says_so() {
        let dir = committed("act-no-origin");

        for outcome in [repo(&dir).push(), repo(&dir).pull(), repo(&dir).pull_and_push()] {
            assert_eq!(outcome, Err("this repository has no remote named 'origin'".to_string()));
        }
    }

    #[test]
    fn a_detached_head_is_not_pushed() {
        let (_, dir) = published("act-detached");
        run(&dir, &["switch", "-q", "--detach"]);

        let error = repo(&dir).push().expect_err("detached");

        assert!(error.contains("HEAD"), "{error}");
    }

    #[test]
    fn a_pull_brings_the_remote_commits() {
        let (remote, dir) = published("act-pull");
        pushed_by_another(&remote, "act-pull-other", "theirs");

        repo(&dir).pull().expect("pull");

        assert!(dir.join("theirs").is_file());
    }

    #[test]
    fn pull_and_push_puts_local_commits_on_top() {
        let (remote, dir) = published("act-both");
        pushed_by_another(&remote, "act-both-other", "theirs");
        write(&dir, "mine", "mine\n");
        commit_all(&dir);

        repo(&dir).pull_and_push().expect("pull and push");

        assert_eq!(git(&remote, &["rev-parse", "main"]), git(&dir, &["rev-parse", "HEAD"]));
        assert_eq!(git(&dir, &["rev-list", "--merges", "--count", "HEAD"]), "0");
    }

    #[test]
    fn a_remote_that_does_not_answer_is_cut_off() {
        let dir = committed("act-silent");
        run(&dir, &["remote", "add", "origin", "git@nowhere.invalid:o/r.git"]);
        run(&dir, &["config", "core.sshCommand", "sleep 30; true"]);
        let mut repo = repo(&dir);
        repo.network_timeout = Duration::from_millis(500);
        let started = Instant::now();

        let error = repo.push().expect_err("cut off");

        assert!(error.starts_with("timed out"), "{error}");
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn git_and_ssh_have_nobody_to_ask() {
        let command = repo(&committed("act-prompts")).command(&["push"]);
        let set: Vec<(&OsStr, Option<&OsStr>)> = command.get_envs().collect();

        for (name, value) in [
            ("GIT_TERMINAL_PROMPT", "0"),
            ("GIT_EDITOR", "true"),
            ("GIT_MERGE_AUTOEDIT", "no"),
            ("SSH_ASKPASS_REQUIRE", "force"),
            ("SSH_ASKPASS", "false"),
        ] {
            assert!(set.contains(&(OsStr::new(name), Some(OsStr::new(value)))), "{name}");
        }
    }

    #[test]
    fn hooks_keep_the_locale_of_the_user() {
        let dir = committed("act-locale");
        hook(&dir, "pre-commit", "#!/bin/sh\necho \"locale=${LC_ALL:-unset}\"\n");
        write(&dir, "a", "edited\n");

        let said = repo(&dir).commit_picking(&paths(&["a"]), &[], "message").expect("commit");

        let locale = std::env::var("LC_ALL").unwrap_or_else(|_| "unset".to_string());
        assert!(said.contains(&format!("locale={locale}")), "{said}");
    }

    #[test]
    fn update_from_main_merges_what_the_remote_has() {
        let (remote, dir) = published("act-update");
        run(&dir, &["switch", "-q", "-c", "topic"]);
        write(&dir, "mine", "mine\n");
        commit_all(&dir);
        pushed_by_another(&remote, "act-update-other", "theirs");

        repo(&dir).update_from_main().expect("update");

        assert!(dir.join("theirs").is_file());
        assert_eq!(git(&dir, &["rev-list", "--merges", "--count", "HEAD"]), "1");
    }

    #[test]
    fn the_main_branch_is_the_one_origin_names_or_else_main_or_master() {
        let (_, dir) = published("act-base");
        let remote_head = "refs/remotes/origin/HEAD";
        run(&dir, &["update-ref", "refs/remotes/origin/trunk", "HEAD"]);
        run(&dir, &["symbolic-ref", remote_head, "refs/remotes/origin/trunk"]);
        assert_eq!(repo(&dir).base_branch(), Ok("trunk".to_string()));

        run(&dir, &["symbolic-ref", "--delete", remote_head]);
        assert_eq!(repo(&dir).base_branch(), Ok("main".to_string()));

        run(&dir, &["update-ref", "-d", "refs/remotes/origin/main"]);
        run(&dir, &["update-ref", "refs/remotes/origin/master", "HEAD"]);
        assert_eq!(repo(&dir).base_branch(), Ok("master".to_string()));

        run(&dir, &["update-ref", "-d", "refs/remotes/origin/master"]);
        assert!(repo(&dir).base_branch().is_err());
    }

    /// `main` with one commit and `other` with one more, adding `file`.
    fn diverging(name: &str, file: &str) -> PathBuf {
        let dir = committed(name);
        run(&dir, &["switch", "-q", "-c", "other"]);
        write(&dir, file, "theirs\n");
        commit_all(&dir);
        run(&dir, &["switch", "-q", "main"]);
        dir
    }

    #[test]
    fn only_an_existing_branch_is_merged() {
        let dir = diverging("act-merge", "b");
        for name in ["--abort", "-x", "missing", "HEAD~1", ""] {
            assert!(repo(&dir).merge_locally(name).is_err(), "{name:?}");
        }

        repo(&dir).merge_locally("other").expect("merge");

        assert!(dir.join("b").is_file());
    }

    #[test]
    fn a_merge_with_conflicts_fails_and_marks_them() {
        let dir = diverging("act-merge-conflict", "a");
        write(&dir, "a", "ours\n");
        commit_all(&dir);

        let error = repo(&dir).merge_locally("other").expect_err("conflict");

        assert!(error.contains("CONFLICT"), "{error}");
        assert_eq!(read_status(&dir).files[0].kind, ChangeKind::Conflicted);
    }

    /// Ignores `local.conf` and writes it, so only the working tree holds it.
    fn keep_locally(dir: &Path) {
        write(dir, ".git/info/exclude", "local.conf\n");
        write(dir, "local.conf", "mine\n");
    }

    fn assert_kept(dir: &Path, outcome: Result<String, String>) {
        let error = outcome.expect_err("refused");
        assert!(error.starts_with("'local.conf' is not in git"), "{error}");
        assert_eq!(std::fs::read_to_string(dir.join("local.conf")).expect("conf"), "mine\n");
    }

    #[test]
    fn a_merge_never_writes_over_a_file_git_does_not_hold() {
        let dir = diverging("act-ignored-merge", "local.conf");
        // A commit on this side too: git alone would overwrite the file silently.
        write(&dir, "b", "b\n");
        commit_all(&dir);
        keep_locally(&dir);

        assert_kept(&dir, repo(&dir).merge_locally("other"));
    }

    #[test]
    fn a_pull_never_writes_over_a_file_git_does_not_hold() {
        let (remote, dir) = published("act-ignored-pull");
        pushed_by_another(&remote, "act-ignored-pull-other", "local.conf");
        write(&dir, "mine", "mine\n");
        commit_all(&dir);
        keep_locally(&dir);

        assert_kept(&dir, repo(&dir).pull());
        assert_kept(&dir, repo(&dir).pull_and_push());
        assert_kept(&dir, repo(&dir).update_from_main());
    }

    #[test]
    fn pull_and_push_keeps_the_merge_of_an_update() {
        let (remote, dir) = published("act-keep-merge");
        run(&dir, &["switch", "-q", "-c", "topic"]);
        repo(&dir).push().expect("publish");
        write(&dir, "mine", "mine\n");
        commit_all(&dir);
        pushed_by_another(&remote, "act-keep-merge-other", "theirs");
        repo(&dir).update_from_main().expect("update");

        repo(&dir).pull_and_push().expect("pull and push");

        assert_eq!(git(&dir, &["rev-list", "--merges", "--count", "HEAD"]), "1");
        assert_eq!(git(&remote, &["rev-parse", "topic"]), git(&dir, &["rev-parse", "HEAD"]));
    }

    fn program(path: &Path, script: &str) {
        std::fs::write(path, script).expect("write");
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).expect("chmod");
    }

    #[test]
    fn the_path_is_the_one_the_login_shell_reports() {
        let shell = empty_dir("act-shell").join("shell");
        program(&shell, "#!/bin/sh\necho welcome\nprintf '\\nPULSO_PATH=/custom/bin:/usr/bin\\n'\necho bye\n");
        let found = |shell: &str| login_path(shell, &Running::default());

        assert_eq!(found(shell.to_str().expect("utf-8")), Some("/custom/bin:/usr/bin".to_string()));
        assert!(found("/bin/sh").is_some_and(|path| path.contains("/bin")));
        assert_eq!(found("/no/such/shell"), None);
    }

    #[test]
    fn hooks_find_the_programs_of_that_path() {
        let dir = committed("act-hook-path");
        let bin = empty_dir("act-hook-bin");
        program(&bin.join("pulso-helper"), "#!/bin/sh\necho helper ran\n");
        hook(&dir, "pre-commit", "#!/bin/sh\npulso-helper\n");
        write(&dir, "a", "edited\n");
        let mut repo = repo(&dir);
        repo.search_path = Some(format!("{}:/usr/bin:/bin", bin.display()));

        let said = repo.commit_picking(&paths(&["a"]), &[], "message").expect("commit");

        assert!(said.contains("helper ran"), "{said}");
    }

    fn read(dir: &Path, file: &str) -> String {
        std::fs::read_to_string(dir.join(file)).expect("read")
    }

    #[test]
    fn a_file_left_unticked_never_rides_along_with_a_removal() {
        let dir = committed("fix-removal");
        write(&dir, "local.conf", "old\n");
        commit_all(&dir);
        run(&dir, &["rm", "-q", "--cached", "local.conf"]);
        write(&dir, ".git/info/exclude", "local.conf\n");
        write(&dir, "local.conf", "new secret\n");
        write(&dir, "a", "left out\n");

        repo(&dir).commit_picking(&paths(&["local.conf"]), &[], "untrack").expect("commit");

        assert_eq!(last_changes(&dir), "D\tlocal.conf");
        assert_eq!(pending(&dir), ["a"]);
    }

    #[test]
    fn a_new_file_under_the_old_name_of_a_rename_stays_out() {
        let dir = committed("fix-old-name");
        run(&dir, &["mv", "a", "a.example"]);
        write(&dir, "a", "private\n");

        repo(&dir).commit_picking(&paths(&["a.example"]), &[], "rename").expect("commit");

        assert_eq!(last_changes(&dir), "D\ta\nA\ta.example");
        assert_eq!(pending(&dir), ["a"]);
    }

    #[test]
    fn the_source_of_a_copy_left_unticked_stays_out() {
        let dir = init("fix-copy");
        let lines = "one\ntwo\nthree\nfour\nfive\nsix\n";
        write(&dir, "source", lines);
        commit_all(&dir);
        run(&dir, &["config", "status.renames", "copies"]);
        write(&dir, "copy", lines);
        write(&dir, "source", &format!("{lines}staged\n"));
        run(&dir, &["add", "source", "copy"]);
        write(&dir, "source", &format!("{lines}staged\nnot staged\n"));

        repo(&dir).commit_picking(&paths(&["copy"]), &[], "copy").expect("commit");

        assert_eq!(last_changes(&dir), "A\tcopy");
        assert_eq!(git(&dir, &["show", ":source"]), format!("{lines}staged"));
    }

    #[test]
    fn a_commit_that_leaves_a_staged_file_out_carries_renames_and_removals() {
        let dir = init("fix-moved-apart");
        for file in ["old name", "gone", "kept"] {
            write(&dir, file, &format!("{file}\n"));
        }
        commit_all(&dir);
        run(&dir, &["mv", "old name", "new name"]);
        run(&dir, &["rm", "-q", "gone"]);
        write(&dir, "staged", "kept in the index\n");
        run(&dir, &["add", "staged"]);

        repo(&dir).commit_picking(&paths(&["new name", "gone"]), &[], "move").expect("commit");

        assert_eq!(last_changes(&dir), "D\tgone\nA\tnew name\nD\told name");
        assert_eq!(git(&dir, &["status", "--porcelain"]), "A  staged");
    }

    #[test]
    fn the_first_commit_can_leave_a_staged_file_out() {
        let dir = init("fix-first-apart");
        write(&dir, "a", "a\n");
        write(&dir, "b", "b\n");
        run(&dir, &["add", "b"]);

        repo(&dir).commit_picking(&paths(&["a"]), &[], "only a").expect("commit");

        assert_eq!(git(&dir, &["ls-tree", "--name-only", "HEAD"]), "a");
        assert_eq!(git(&dir, &["status", "--porcelain"]), "A  b");
    }

    #[test]
    fn a_file_that_became_a_folder_brings_nothing_from_inside() {
        let dir = committed("fix-file-to-folder");
        std::fs::remove_file(dir.join("a")).expect("remove");
        write(&dir, "a/inner", "left out\n");

        repo(&dir).commit_picking(&paths(&["a"]), &[], "drop a").expect("commit");

        assert_eq!(last_changes(&dir), "D\ta");
        assert_eq!(pending(&dir), ["a/inner"]);
    }

    #[test]
    fn a_tracked_file_in_an_ignored_folder_is_committed() {
        let dir = committed("fix-ignored-folder");
        write(&dir, "shared/settings", "one\n");
        commit_all(&dir);
        write(&dir, ".git/info/exclude", "shared/\n");
        write(&dir, "shared/settings", "two\n");

        repo(&dir).commit_picking(&paths(&["shared/settings"]), &[], "settings").expect("commit");

        assert_eq!(last_changes(&dir), "M\tshared/settings");
    }

    #[test]
    fn a_repository_inside_is_still_taken_as_a_link() {
        let dir = committed("fix-nested");
        let inner = dir.join("inner");
        std::fs::create_dir(&inner).expect("dir");
        run(&inner, &["init", "-q"]);
        run(&inner, &["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "inner"]);

        repo(&dir).commit_picking(&paths(&["inner/"]), &[], "link").expect("commit");

        assert!(git(&dir, &["ls-tree", "HEAD", "inner"]).starts_with("160000 commit"));
    }

    #[test]
    fn a_file_taken_out_of_git_is_not_added_back() {
        let dir = committed("fix-untrack");
        run(&dir, &["rm", "-q", "--cached", "a"]);

        repo(&dir).commit_picking(&paths(&["a"]), &[], "untrack").expect("commit");

        assert_eq!(last_changes(&dir), "D\ta");
        assert_eq!(read(&dir, "a"), "base\n");
    }

    /// Makes `main` and `other` change `a` their own way (`None`: removed) and
    /// stops their merge there.
    fn stop_a_merge_on_a(dir: &Path, theirs: Option<&str>, ours: &str) {
        run(dir, &["switch", "-q", "-c", "other"]);
        match theirs {
            Some(content) => write(dir, "a", content),
            None => std::fs::remove_file(dir.join("a")).expect("remove"),
        }
        commit_all(dir);
        run(dir, &["switch", "-q", "main"]);
        write(dir, "a", ours);
        commit_all(dir);
        assert!(text(dir, &["merge", "other"]).is_err());
    }

    fn assert_left_to_git(dir: &Path) {
        let error = repo(dir).commit_picking(&paths(&["a"]), &[], "merge").expect_err("unresolved");
        assert_eq!(error, "'a' is in conflict: resolve it and git add it first");
        assert_eq!(read_status(dir).files[0].kind, ChangeKind::Conflicted);

        // Keeping our side would leave nothing changed, so it settles on another.
        write(dir, "a", "settled\n");
        run(dir, &["add", "a"]);
        repo(dir).commit_picking(&paths(&["a"]), &[], "merge").expect("commit");
    }

    #[test]
    fn a_binary_conflict_is_resolved_in_git() {
        let dir = committed("fix-binary");
        stop_a_merge_on_a(&dir, Some("theirs\0"), "ours\0");
        assert_left_to_git(&dir);
    }

    #[test]
    fn a_conflict_in_a_file_marked_binary_is_resolved_in_git() {
        let dir = committed("fix-attribute");
        write(&dir, ".git/info/attributes", "a binary\n");
        stop_a_merge_on_a(&dir, Some("theirs\n"), "ours\n");
        assert_left_to_git(&dir);
    }

    #[test]
    fn a_conflict_between_a_change_and_a_removal_is_resolved_in_git() {
        let dir = committed("fix-modify-delete");
        stop_a_merge_on_a(&dir, None, "ours\n");
        assert_left_to_git(&dir);
    }

    #[test]
    fn a_merge_is_not_committed_leaving_a_staged_file_out() {
        let dir = committed("fix-merge-apart");
        stop_a_merge_on_a(&dir, Some("theirs\n"), "ours\n");
        write(&dir, "a", "both\n");
        write(&dir, "other-work", "staged\n");
        run(&dir, &["add", "other-work"]);
        let before = git(&dir, &["status", "--porcelain"]);

        let error = repo(&dir).commit_picking(&paths(&["a"]), &[], "merge").expect_err("partial");

        assert!(error.contains("tick every staged file"), "{error}");
        assert_eq!(git(&dir, &["status", "--porcelain"]), before);
    }

    #[test]
    fn a_merge_is_concluded_with_an_unrelated_new_file_left_out() {
        let dir = committed("fix-merge-new-file");
        stop_a_merge_on_a(&dir, Some("theirs\n"), "ours\n");
        write(&dir, "a", "both\n");
        write(&dir, "notes", "mine\n");

        repo(&dir).commit_picking(&paths(&["a"]), &[], "merge").expect("commit");

        assert_eq!(git(&dir, &["rev-list", "--merges", "--count", "HEAD"]), "1");
        assert_eq!(pending(&dir), ["notes"]);
    }

    /// Commits `local.conf` on `main`, takes it out of git again and keeps it with
    /// other content; `publish` says whether the remote got it in between.
    fn taken_out_of_git(name: &str, publish: bool) -> (PathBuf, PathBuf) {
        let (remote, dir) = published(name);
        write(&dir, "local.conf", "shared\n");
        commit_all(&dir);
        if publish {
            run(&dir, &["push", "-q"]);
        }
        run(&dir, &["rm", "-q", "--cached", "local.conf"]);
        write(&dir, ".git/info/exclude", "local.conf\n");
        run(&dir, &["commit", "-q", "-m", "untrack"]);
        write(&dir, "local.conf", "mine\n");
        (remote, dir)
    }

    #[test]
    fn a_rebase_never_writes_over_a_file_taken_out_of_git() {
        let (remote, dir) = taken_out_of_git("fix-rebase", true);
        pushed_by_another(&remote, "fix-rebase-other", "theirs");

        assert_kept(&dir, repo(&dir).pull_and_push());
        run(&dir, &["config", "pull.rebase", "true"]);
        assert_kept(&dir, repo(&dir).pull());
    }

    #[test]
    fn a_merge_never_writes_over_a_changed_file_taken_out_of_git() {
        let (remote, dir) = taken_out_of_git("fix-merge-changed", true);
        pushed_by_another(&remote, "fix-merge-changed-other", "local.conf");
        run(&dir, &["config", "pull.rebase", "false"]);

        assert_kept(&dir, repo(&dir).pull());
        assert_kept(&dir, repo(&dir).update_from_main());
    }

    #[test]
    fn a_rebase_never_writes_over_what_its_own_commits_bring_back() {
        let (remote, dir) = taken_out_of_git("fix-replay", false);
        pushed_by_another(&remote, "fix-replay-other", "theirs");

        assert_kept(&dir, repo(&dir).pull_and_push());
    }

    #[test]
    fn nothing_is_refused_when_nothing_comes_in() {
        let (remote, dir) = taken_out_of_git("fix-up-to-date", false);

        repo(&dir).pull_and_push().expect("push");

        assert_eq!(read(&dir, "local.conf"), "mine\n");
        assert_eq!(git(&remote, &["rev-parse", "main"]), git(&dir, &["rev-parse", "HEAD"]));
    }

    #[test]
    fn a_file_where_a_folder_comes_in_is_kept() {
        let dir = diverging("fix-ancestor", "cache/entry");
        write(&dir, "b", "b\n");
        commit_all(&dir);
        write(&dir, ".git/info/exclude", "cache\n");
        write(&dir, "cache", "mine\n");

        let error = repo(&dir).merge_locally("other").expect_err("refused");

        assert!(error.starts_with("'cache' is not in git"), "{error}");
        assert_eq!(read(&dir, "cache"), "mine\n");
    }

    #[test]
    fn an_ignored_file_is_kept_whatever_the_case_of_the_incoming_name() {
        let dir = diverging("fix-case", "local.conf");
        if text(&dir, &["config", "--bool", "core.ignorecase"]).is_ok_and(|value| value.trim() == "true") {
            write(&dir, "b", "b\n");
            commit_all(&dir);
            write(&dir, ".git/info/exclude", "Local.conf\n");
            write(&dir, "Local.conf", "mine\n");

            assert!(repo(&dir).merge_locally("other").is_err());
            assert_eq!(read(&dir, "Local.conf"), "mine\n");
        }
    }

    #[test]
    fn a_change_of_case_or_a_folder_turned_into_a_file_is_merged() {
        let dir = committed("fix-shapes");
        write(&dir, "Readme", "text\n");
        write(&dir, "d/inner", "inner\n");
        commit_all(&dir);
        run(&dir, &["switch", "-q", "-c", "other"]);
        run(&dir, &["mv", "Readme", "readme"]);
        run(&dir, &["rm", "-q", "-r", "d"]);
        write(&dir, "d", "now a file\n");
        commit_all(&dir);
        run(&dir, &["switch", "-q", "main"]);

        repo(&dir).merge_locally("other").expect("merge");

        assert_eq!(read(&dir, "d"), "now a file\n");
    }

    #[test]
    fn fetching_brings_in_what_others_pushed_without_touching_the_branch() {
        let (remote, dir) = published("fetch-brings");
        pushed_by_another(&remote, "fetch-brings-other", "theirs.txt");
        let before = git(&dir, &["rev-parse", "HEAD"]);

        repo(&dir).fetch().expect("fetch");

        assert_eq!(read_status(&dir).behind, 1);
        assert_eq!(git(&dir, &["rev-parse", "HEAD"]), before);
        assert!(!dir.join("theirs.txt").exists());
    }

    #[test]
    fn fetching_without_origin_says_so() {
        let dir = committed("fetch-no-origin");
        assert_eq!(repo(&dir).fetch(), Err(NO_ORIGIN.to_string()));
    }

    #[test]
    fn the_last_fetch_is_known_once_there_has_been_one() {
        let (_remote, dir) = published("fetch-when");
        let _ = fs::remove_file(dir.join(".git/FETCH_HEAD"));
        assert_eq!(last_fetched(&dir), Ok(None));

        repo(&dir).fetch().expect("fetch");

        let at = last_fetched(&dir).expect("read").expect("a time");
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).expect("clock").as_secs() as i64;
        assert!((now - at).abs() < 60, "{at} vs {now}");
    }

    #[test]
    fn the_last_fetch_of_a_folder_outside_a_repository_is_an_error() {
        assert_eq!(last_fetched(&empty_dir("fetch-none")), Err("not a git repository".to_string()));
    }

    const TEN: &str = "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n";

    /// A repository whose `ten.txt` has line 2 and line 9 changed: four changes, in two hunks.
    fn two_edits(name: &str) -> (PathBuf, PartialFile) {
        let dir = committed(name);
        write(&dir, "ten.txt", TEN);
        commit_all(&dir);
        write(&dir, "ten.txt", &TEN.replace("2\n", "TWO\n").replace("9\n", "NINE\n"));
        let diff = diff_head(&dir, "ten.txt").expect("diff");
        (dir, PartialFile { path: "ten.txt".to_string(), diff, skipped: vec![2, 3] })
    }

    #[test]
    fn a_commit_takes_only_the_picked_lines_of_a_file() {
        let (dir, partial) = two_edits("pick-lines");

        repo(&dir).commit_picking(&paths(&["ten.txt"]), &[partial], "line two").expect("commit");

        assert_eq!(git(&dir, &["show", "HEAD:ten.txt"]), TEN.replace("2\n", "TWO\n").trim_end());
        // The working tree keeps both edits, and the one left out is still to be staged.
        assert!(fs::read_to_string(dir.join("ten.txt")).expect("read").contains("NINE"));
        let file = read_status(&dir).files.remove(0);
        assert_eq!((file.path.as_str(), file.staged.is_none(), file.unstaged.is_some()), ("ten.txt", true, true));
        assert_eq!(git(&dir, &["diff", "HEAD", "--numstat"]), "1\t1\tten.txt");
    }

    #[test]
    fn picking_lines_leaves_other_staged_files_staged_and_whole_files_whole() {
        let (dir, partial) = two_edits("pick-others");
        write(&dir, "other", "staged\n");
        run(&dir, &["add", "other"]);
        write(&dir, "a", "whole\n");

        repo(&dir).commit_picking(&paths(&["ten.txt", "a"]), &[partial], "mixed").expect("commit");

        assert_eq!(git(&dir, &["show", "HEAD:a"]), "whole");
        assert_eq!(git(&dir, &["diff", "--cached", "--name-only"]), "other");
        assert_eq!(last_changes(&dir), "M\ta\nM\tten.txt");
    }

    #[test]
    fn what_was_staged_in_a_picked_file_is_not_lost_from_the_working_tree() {
        let (dir, partial) = two_edits("pick-staged");
        run(&dir, &["add", "ten.txt"]);

        repo(&dir).commit_picking(&paths(&["ten.txt"]), &[partial], "line two").expect("commit");

        let file = read_status(&dir).files.remove(0);
        assert!(file.staged.is_none() && file.unstaged.is_some(), "{file:?}");
        assert!(fs::read_to_string(dir.join("ten.txt")).expect("read").contains("NINE"));
    }

    #[test]
    fn lines_chosen_on_a_file_that_changed_since_are_refused() {
        let (dir, partial) = two_edits("pick-stale");
        write(&dir, "ten.txt", &TEN.replace("2\n", "ZWEI\n").replace("9\n", "NINE\n"));
        let before = git(&dir, &["rev-parse", "HEAD"]);

        let result = repo(&dir).commit_picking(&paths(&["ten.txt"]), &[partial], "stale");

        assert!(result.expect_err("refused").contains("changed since"));
        assert_eq!(git(&dir, &["rev-parse", "HEAD"]), before);
    }

    #[test]
    fn lines_can_only_be_picked_in_a_changed_file_that_was_committed_before() {
        let dir = committed("pick-kinds");
        write(&dir, "new.txt", "one\n");
        let diff = "@@ -0,0 +1 @@\n+one\n".to_string();
        let partial = PartialFile { path: "new.txt".to_string(), diff, skipped: vec![] };

        assert!(repo(&dir).commit_picking(&paths(&["new.txt"]), &[partial], "new").is_err());
        let missing = PartialFile { path: "a".to_string(), diff: String::new(), skipped: vec![] };
        assert!(repo(&dir).commit_picking(&paths(&["new.txt"]), &[missing], "other").is_err());
    }

    #[test]
    fn picking_lines_keeps_a_missing_final_newline_and_carriage_returns() {
        let dir = committed("pick-endings");
        let old = "one\r\ntwo\r\n3\r\n4\r\n5\r\n6\r\n7\r\n8\r\nlast";
        write(&dir, "crlf.txt", old);
        commit_all(&dir);
        write(&dir, "crlf.txt", &old.replace("one", "ONE").replace("last", "LAST"));
        let diff = diff_head(&dir, "crlf.txt").expect("diff");
        // Changes: 0 -one, 1 +ONE, 2 -last, 3 +LAST. Only the first line is taken.
        let partial = PartialFile { path: "crlf.txt".to_string(), diff, skipped: vec![2, 3] };

        repo(&dir).commit_picking(&paths(&["crlf.txt"]), &[partial], "first line").expect("commit");

        let bytes = git_command(&dir).args(["show", "HEAD:crlf.txt"]).output().expect("git").stdout;
        assert_eq!(String::from_utf8(bytes).expect("utf-8"), old.replace("one", "ONE"));
    }

    #[test]
    fn lines_are_not_picked_in_a_file_with_staged_and_unstaged_changes() {
        let dir = committed("pick-both-sides");
        write(&dir, "ten.txt", TEN);
        commit_all(&dir);
        write(&dir, "ten.txt", &TEN.replace("2\n", "STAGED\n"));
        run(&dir, &["add", "ten.txt"]);
        let staged = git(&dir, &["rev-parse", ":ten.txt"]);
        write(&dir, "ten.txt", &TEN.replace("2\n", "WORKTREE\n").replace("9\n", "NINE\n"));
        let diff = diff_head(&dir, "ten.txt").expect("diff");
        let partial = PartialFile { path: "ten.txt".to_string(), diff, skipped: vec![2, 3] };
        let before = git(&dir, &["rev-parse", "HEAD"]);

        let result = repo(&dir).commit_picking(&paths(&["ten.txt"]), &[partial], "pick");

        assert!(result.expect_err("refused").contains("stage or unstage"));
        // Nothing moved: the staged version is still the one in the index.
        assert_eq!(git(&dir, &["rev-parse", "HEAD"]), before);
        assert_eq!(git(&dir, &["rev-parse", ":ten.txt"]), staged);
    }
}
