//! Reads a repository through the `git` command line, never through a shell.
use std::collections::HashMap;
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

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct GitStatus {
    /// The branch name, or the short commit when the head is detached.
    pub branch: String,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub files: Vec<ChangedFile>,
}

fn git_command(dir: &Path) -> Command {
    let mut command = Command::new("git");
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
            .env("GIT_CONFIG_NOSYSTEM", "1");
    }
    command
}

fn cannot_run(error: std::io::Error) -> String {
    format!("cannot run git: {error}")
}

fn failure(stderr: &[u8]) -> String {
    String::from_utf8_lossy(stderr).trim().to_string()
}

fn text(dir: &Path, args: &[&str]) -> Result<String, String> {
    let output = git_command(dir).args(args).output().map_err(cannot_run)?;
    if !output.status.success() {
        return Err(failure(&output.stderr));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// The repository's root, or `None` when `cwd` is not inside one.
fn repository(cwd: &Path) -> Result<Option<PathBuf>, String> {
    match text(cwd, &["rev-parse", "--show-toplevel"]) {
        Ok(root) => Ok(Some(PathBuf::from(root.trim_end_matches('\n')))),
        Err(error) if error.contains("not a git repository") => Ok(None),
        Err(error) => Err(error),
    }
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
    let Some(root) = repository(cwd)? else {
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
fn capped_diff(root: &Path, args: &[&str]) -> Result<String, String> {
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
    // Taken as written, from the root: no globs and no options.
    let spec = |path: &str| format!(":(top,literal){path}");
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

#[tauri::command(async)]
pub fn git_status(cwd: String) -> Result<Option<GitStatus>, String> {
    status(Path::new(&cwd))
}

#[tauri::command(async)]
pub fn git_diff(cwd: String, file_path: String, staged: bool) -> Result<String, String> {
    diff(Path::new(&cwd), &file_path, staged)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn run(dir: &Path, args: &[&str]) {
        let output = git_command(dir).args(args).output().expect("git");
        assert!(
            output.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    fn empty_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pulso-git-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        // Resolved, because git reports the real path of the repository.
        dir.canonicalize().expect("canonical")
    }

    fn init(name: &str) -> PathBuf {
        let dir = empty_dir(name);
        run(&dir, &["init", "-q", "-b", "main"]);
        run(&dir, &["config", "user.name", "Test"]);
        run(&dir, &["config", "user.email", "test@example.com"]);
        dir
    }

    fn write(dir: &Path, file: &str, content: &str) {
        let path = dir.join(file);
        fs::create_dir_all(path.parent().expect("parent")).expect("dirs");
        fs::write(path, content).expect("write");
    }

    fn commit_all(dir: &Path) {
        run(dir, &["add", "-A"]);
        run(dir, &["commit", "-q", "-m", "commit"]);
    }

    fn read_status(dir: &Path) -> GitStatus {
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
        write(&dir, "sub/a*.txt", "one\n");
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
}
