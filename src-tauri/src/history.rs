//! Reads the commits of a repository: the list, the files of one, and its diff.
use std::collections::HashMap;
use std::path::Path;

use serde::Serialize;

use crate::git::{capped_diff, repository, spec, text, ChangeKind, LineStat};

const LOG_LIMIT: u32 = 200;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub hash: String,
    pub subject: String,
    pub author: String,
    /// Seconds since the epoch.
    pub date: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitFile {
    pub path: String,
    pub old_path: Option<String>,
    pub kind: ChangeKind,
    pub stat: LineStat,
}

fn parse_log(listing: &str) -> Vec<Commit> {
    listing
        .split('\x1e')
        .filter_map(|record| {
            let mut fields = record.trim_start_matches('\n').split('\x1f');
            Some(Commit {
                hash: fields.next().filter(|hash| !hash.is_empty())?.to_string(),
                author: fields.next()?.to_string(),
                date: fields.next()?.parse().ok()?,
                subject: fields.next()?.to_string(),
            })
        })
        .collect()
}

/// A commit named by hash only: anything else could be read as an option.
fn checked_hash(hash: &str) -> Result<&str, String> {
    let valid = (7..=64).contains(&hash.len()) && hash.chars().all(|c| c.is_ascii_hexdigit());
    if valid {
        Ok(hash)
    } else {
        Err(format!("'{hash}' is not a commit"))
    }
}

/// The latest commits of the current branch, newest first. Empty before the first commit.
pub fn log(cwd: &Path, limit: u32) -> Result<Vec<Commit>, String> {
    let root = repository(cwd)?.ok_or("not a git repository")?;
    let count = format!("-n{}", limit.clamp(1, LOG_LIMIT));
    match text(&root, &["log", &count, "--format=%H%x1f%an%x1f%at%x1f%s%x1e"]) {
        Ok(listing) => Ok(parse_log(&listing)),
        // A repository without commits has no log to read.
        Err(error) if error.contains("does not have any commits") => Ok(Vec::new()),
        Err(error) => Err(error),
    }
}

fn kind_of(code: &str) -> ChangeKind {
    match code.chars().next() {
        Some('A') => ChangeKind::Added,
        Some('D') => ChangeKind::Deleted,
        Some('R' | 'C') => ChangeKind::Renamed,
        _ => ChangeKind::Modified,
    }
}

/// `(kind, path, old path)` of each file, from `--name-status -z`.
fn parse_name_status(listing: &str) -> Vec<(ChangeKind, String, Option<String>)> {
    let mut parts = listing.split('\0').filter(|part| !part.is_empty());
    let mut files = Vec::new();
    while let Some(code) = parts.next() {
        let kind = kind_of(code);
        let Some(first) = parts.next() else { break };
        if kind == ChangeKind::Renamed {
            let Some(second) = parts.next() else { break };
            files.push((kind, second.to_string(), Some(first.to_string())));
        } else {
            files.push((kind, first.to_string(), None));
        }
    }
    files
}

/// Line counts by new path, from `--numstat -z`. Binary files have none.
fn parse_numstat(listing: &str) -> HashMap<String, LineStat> {
    let mut parts = listing.split('\0').filter(|part| !part.is_empty());
    let mut counts = HashMap::new();
    while let Some(record) = parts.next() {
        let mut fields = record.splitn(3, '\t');
        let (Some(added), Some(removed), Some(path)) = (fields.next(), fields.next(), fields.next()) else {
            continue;
        };
        // A rename lists no path here, then the old path and the new one.
        let path = if path.is_empty() {
            parts.next();
            parts.next().unwrap_or_default()
        } else {
            path
        };
        counts.insert(
            path.to_string(),
            LineStat {
                added: added.parse().ok(),
                removed: removed.parse().ok(),
            },
        );
    }
    counts
}

/// The files a commit changed, with their line counts.
pub fn commit_files(cwd: &Path, hash: &str) -> Result<Vec<CommitFile>, String> {
    let root = repository(cwd)?.ok_or("not a git repository")?;
    let hash = checked_hash(hash)?;
    // A merge is read against its first parent: what it brought into the branch.
    let show = |flag: &str| text(&root, &["show", "--no-color", "--format=", "-m", "--first-parent", "-M", "-z", flag, hash]);
    let counts = parse_numstat(&show("--numstat")?);
    Ok(parse_name_status(&show("--name-status")?)
        .into_iter()
        .map(|(kind, path, old_path)| CommitFile {
            stat: counts.get(&path).copied().unwrap_or(LineStat { added: None, removed: None }),
            path,
            old_path,
            kind,
        })
        .collect())
}

/// The unified diff of one file of a commit. `old_path` keeps a rename from reading as a new file.
pub fn commit_diff(cwd: &Path, hash: &str, path: &str, old_path: Option<&str>) -> Result<String, String> {
    let root = repository(cwd)?.ok_or("not a git repository")?;
    let hash = checked_hash(hash)?;
    let (file, old) = (spec(path), old_path.map(spec));
    let mut args = vec!["show", "--no-color", "--no-ext-diff", "--no-textconv", "--format=", "-m", "--first-parent", "-M", hash, "--", &file];
    args.extend(old.as_deref());
    capped_diff(&root, &args)
}

#[tauri::command(async)]
pub fn git_log(cwd: String, limit: u32) -> Result<Vec<Commit>, String> {
    log(Path::new(&cwd), limit)
}

#[tauri::command(async)]
pub fn git_commit_files(cwd: String, hash: String) -> Result<Vec<CommitFile>, String> {
    commit_files(Path::new(&cwd), &hash)
}

#[tauri::command(async)]
pub fn git_commit_diff(cwd: String, hash: String, file_path: String, old_path: Option<String>) -> Result<String, String> {
    commit_diff(Path::new(&cwd), &hash, &file_path, old_path.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::tests::{init, run, write};

    fn commit(dir: &Path, message: &str) {
        run(dir, &["add", "-A"]);
        run(dir, &["commit", "-q", "-m", message]);
    }

    #[test]
    fn the_log_is_read_newest_first_with_its_subject_author_and_date() {
        let dir = init("history-log");
        write(&dir, "a.txt", "1\n");
        commit(&dir, "first");
        write(&dir, "a.txt", "2\n");
        commit(&dir, "second: with a colon");

        let commits = log(&dir, 10).expect("log");

        assert_eq!(commits.iter().map(|c| c.subject.as_str()).collect::<Vec<_>>(), ["second: with a colon", "first"]);
        assert_eq!(commits[0].author, "Test");
        assert_eq!(commits[0].hash.len(), 40);
        assert!(commits[0].date > 1_000_000_000);
        assert_eq!(log(&dir, 1).expect("log").len(), 1);
    }

    #[test]
    fn a_repository_without_commits_has_an_empty_log() {
        let dir = init("history-empty");
        assert_eq!(log(&dir, 10).expect("log"), Vec::new());
    }

    #[test]
    fn a_folder_outside_a_repository_has_no_log() {
        let dir = crate::git::tests::empty_dir("history-none");
        assert_eq!(log(&dir, 10), Err("not a git repository".to_string()));
    }

    #[test]
    fn the_files_of_a_commit_come_with_their_kind_and_counts() {
        let dir = init("history-files");
        write(&dir, "keep.txt", "a\nb\n");
        write(&dir, "old.txt", "x\ny\nz\n");
        write(&dir, "gone.txt", "bye\n");
        commit(&dir, "base");
        write(&dir, "keep.txt", "a\nB\nc\n");
        write(&dir, "new.txt", "hi\n");
        write(&dir, "bin.dat", "a\0b");
        run(&dir, &["rm", "-q", "gone.txt"]);
        run(&dir, &["mv", "old.txt", "moved.txt"]);
        commit(&dir, "second");
        let hash = log(&dir, 1).expect("log").remove(0).hash;

        let mut files = commit_files(&dir, &hash).expect("files");
        files.sort_by(|a, b| a.path.cmp(&b.path));

        let found: Vec<_> = files.iter().map(|f| (f.path.as_str(), f.old_path.as_deref(), f.kind, f.stat.added, f.stat.removed)).collect();
        assert_eq!(
            found,
            [
                ("bin.dat", None, ChangeKind::Added, None, None),
                ("gone.txt", None, ChangeKind::Deleted, Some(0), Some(1)),
                ("keep.txt", None, ChangeKind::Modified, Some(2), Some(1)),
                ("moved.txt", Some("old.txt"), ChangeKind::Renamed, Some(0), Some(0)),
                ("new.txt", None, ChangeKind::Added, Some(1), Some(0)),
            ]
        );
    }

    #[test]
    fn the_first_commit_lists_its_files() {
        let dir = init("history-root");
        write(&dir, "a.txt", "1\n");
        commit(&dir, "first");
        let hash = log(&dir, 1).expect("log").remove(0).hash;

        let files = commit_files(&dir, &hash).expect("files");

        assert_eq!(files.len(), 1);
        assert_eq!(files[0].kind, ChangeKind::Added);
    }

    #[test]
    fn the_diff_of_a_commit_shows_only_that_file() {
        let dir = init("history-diff");
        write(&dir, "a.txt", "one\n");
        write(&dir, "b.txt", "other\n");
        commit(&dir, "base");
        write(&dir, "a.txt", "two\n");
        write(&dir, "b.txt", "changed\n");
        commit(&dir, "second");
        let hash = log(&dir, 1).expect("log").remove(0).hash;

        let diff = commit_diff(&dir, &hash, "a.txt", None).expect("diff");

        assert!(diff.contains("-one") && diff.contains("+two"), "{diff}");
        assert!(!diff.contains("changed"), "{diff}");
    }

    #[test]
    fn a_renamed_file_is_diffed_against_its_old_path() {
        let dir = init("history-rename");
        write(&dir, "old.txt", "1\n2\n3\n4\n");
        commit(&dir, "base");
        run(&dir, &["mv", "old.txt", "new.txt"]);
        commit(&dir, "move");
        let hash = log(&dir, 1).expect("log").remove(0).hash;

        let diff = commit_diff(&dir, &hash, "new.txt", Some("old.txt")).expect("diff");

        assert!(diff.contains("rename from old.txt"), "{diff}");
    }

    #[test]
    fn only_a_hash_names_a_commit() {
        let dir = init("history-hash");
        write(&dir, "a.txt", "1\n");
        commit(&dir, "first");

        assert!(commit_files(&dir, "--output=/tmp/x").is_err());
        assert!(commit_diff(&dir, "HEAD", "a.txt", None).is_err());
    }

    #[test]
    fn a_merge_commit_shows_what_it_brought_in() {
        let dir = init("history-merge");
        write(&dir, "a.txt", "1\n");
        commit(&dir, "base");
        run(&dir, &["switch", "-q", "-c", "topic"]);
        write(&dir, "topic.txt", "new\n");
        commit(&dir, "on topic");
        run(&dir, &["switch", "-q", "main"]);
        write(&dir, "main.txt", "other\n");
        commit(&dir, "on main");
        run(&dir, &["merge", "-q", "--no-ff", "-m", "merge topic", "topic"]);
        let hash = log(&dir, 1).expect("log").remove(0).hash;

        let files = commit_files(&dir, &hash).expect("files");
        let diff = commit_diff(&dir, &hash, "topic.txt", None).expect("diff");

        assert_eq!(files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["topic.txt"]);
        assert!(diff.contains("+new"), "{diff}");
    }
}
