//! Opens pull requests with GitHub's `gh` command.
use std::ffi::{OsStr, OsString};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use serde::Serialize;
use tauri::State;

use crate::git::{repository, text};
use crate::git_actions::{login_path, Repo};
use crate::process::Running;
use crate::pty::PtyManager;

const TIMEOUT: Duration = Duration::from_secs(120);
const NOT_FOUND: &str = "gh is not installed or not on your PATH";

/// What the form of a new pull request starts with.
#[derive(Debug, PartialEq, Serialize)]
pub struct PrPrefill {
    /// The subject of the last commit.
    pub title: String,
    /// The branch `origin` merges into, when it can be told.
    pub base: Option<String>,
}

fn prefill(cwd: &Path, running: Running) -> Result<PrPrefill, String> {
    let repo = Repo::open(cwd, running)?;
    // A repository without commits has no subject to offer.
    let subject = text(cwd, &["log", "-1", "--no-show-signature", "--format=%s"]).unwrap_or_default();
    Ok(PrPrefill {
        title: subject.trim_end().to_string(),
        base: repo.base_branch().ok(),
    })
}

/// The first runnable `program` of an absolute entry: a relative one would be
/// looked for inside the repository.
fn find_program(program: &str, search_path: &OsStr) -> Option<PathBuf> {
    std::env::split_paths(search_path)
        .filter(|folder| folder.is_absolute())
        .map(|folder| folder.join(program))
        .find(|found| {
            found
                .metadata()
                .is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
        })
}

/// Runs `gh pr create` for the current branch and returns what it says, the
/// address of the new pull request included. Nothing goes through a shell.
fn create(
    running: &Running,
    search_path: &OsStr,
    cwd: &Path,
    title: &str,
    body: &str,
    draft: bool,
) -> Result<String, String> {
    if title.trim().is_empty() {
        return Err("write a title first".to_string());
    }
    let root = repository(cwd)?.ok_or("not a git repository")?;
    let mut command = Command::new(find_program("gh", search_path).ok_or(NOT_FOUND)?);
    command
        .args(["pr", "create", "--title", title, "--body-file", "-"])
        .args(draft.then_some("--draft"))
        .current_dir(root)
        .env("PATH", search_path)
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE");
    running.run(command, Some(body.as_bytes().to_vec()), TIMEOUT)
}

#[tauri::command(async)]
pub fn gh_pr_prefill(running: State<'_, Running>, cwd: String) -> Result<PrPrefill, String> {
    prefill(Path::new(&cwd), running.inner().clone())
}

/// Waits for the network, so it runs on its own thread.
#[tauri::command]
pub async fn gh_pr_create(
    running: State<'_, Running>,
    manager: State<'_, PtyManager>,
    cwd: String,
    title: String,
    body: String,
    draft: bool,
) -> Result<String, String> {
    let (running, shell) = (running.inner().clone(), manager.default_shell().to_string());
    tauri::async_runtime::spawn_blocking(move || {
        let search_path = login_path(&shell, &running)
            .map(OsString::from)
            .or_else(|| std::env::var_os("PATH"))
            .unwrap_or_default();
        create(&running, &search_path, Path::new(&cwd), &title, &body, draft)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::tests::{commit_all, committed, empty_dir, init, run, write};
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;

    /// A folder to put on the PATH, holding a `gh` that saves what it is given
    /// next to itself and then runs `answer`.
    fn fake_gh(name: &str, answer: &str) -> PathBuf {
        let bin = empty_dir(name);
        let script = format!(
            "#!/bin/sh\nhere=$(dirname \"$0\")\nprintf '%s\\0' \"$@\" > \"$here/args\"\n\
             cat > \"$here/stdin\"\npwd > \"$here/cwd\"\n\
             printf '%s' \"$GH_PROMPT_DISABLED\" > \"$here/prompts\"\n{answer}\n"
        );
        fs::write(bin.join("gh"), script).expect("write");
        fs::set_permissions(bin.join("gh"), fs::Permissions::from_mode(0o755)).expect("chmod");
        bin
    }

    /// The fake's own folder first, then what its script needs.
    fn path_with(bin: &Path) -> OsString {
        std::env::join_paths([bin, Path::new("/usr/bin"), Path::new("/bin")]).expect("path")
    }

    fn saved(bin: &Path, file: &str) -> String {
        fs::read_to_string(bin.join(file)).unwrap_or_default()
    }

    fn open_with(bin: &Path, repo: &Path, title: &str, body: &str, draft: bool) -> Result<String, String> {
        create(&Running::default(), &path_with(bin), repo, title, body, draft)
    }

    #[test]
    fn the_title_and_the_body_reach_gh_unchanged() {
        let repo = committed("gh-intact");
        let bin = fake_gh("gh-intact-bin", "echo https://github.com/me/site/pull/7");
        let title = r#"fix: "quotes" $(touch pwned) `id` -x"#;
        let body = "First line\n\n- $HOME stays\n- 'quoted'\n";
        fs::create_dir(repo.join("nested")).expect("folder");

        let said = open_with(&bin, &repo.join("nested"), title, body, false);

        assert_eq!(said, Ok("https://github.com/me/site/pull/7".to_string()));
        assert_eq!(saved(&bin, "args"), format!("pr\0create\0--title\0{title}\0--body-file\0-\0"));
        assert_eq!(saved(&bin, "stdin"), body);
        assert_eq!(saved(&bin, "cwd").trim_end(), repo.to_str().expect("utf-8"));
        assert_eq!(saved(&bin, "prompts"), "1");
        assert!(!repo.join("pwned").exists());
    }

    #[test]
    fn a_draft_is_asked_for_only_when_chosen() {
        let repo = committed("gh-draft");
        let bin = fake_gh("gh-draft-bin", "true");

        open_with(&bin, &repo, "work", "", true).expect("created");

        assert_eq!(saved(&bin, "args"), "pr\0create\0--title\0work\0--body-file\0-\0--draft\0");
    }

    #[test]
    fn what_gh_says_when_it_fails_is_the_error() {
        let repo = committed("gh-fails");
        let message = "a pull request for branch \"x\" already exists:\nhttps://github.com/me/site/pull/3";
        let bin = fake_gh("gh-fails-bin", &format!("printf '%s\\n' '{message}' >&2\nexit 1"));

        let said = open_with(&bin, &repo, "work", "", false);

        assert_eq!(said, Err(message.to_string()));
    }

    #[test]
    fn a_missing_gh_is_said_in_words() {
        let repo = committed("gh-absent");
        let nothing = empty_dir("gh-absent-bin");

        let said = create(&Running::default(), nothing.as_os_str(), &repo, "work", "", false);

        assert_eq!(said, Err("gh is not installed or not on your PATH".to_string()));
    }

    #[test]
    fn a_gh_found_through_a_relative_path_entry_is_not_run() {
        // As "." would, reaching whatever `gh` a repository brings along.
        let planted = fake_gh("gh-planted", "true");
        let up = "../".repeat(std::env::current_dir().expect("cwd").components().count());
        let relative = format!("{up}{}", planted.strip_prefix("/").expect("absolute").display());
        assert!(Path::new(&relative).join("gh").is_file());

        assert_eq!(find_program("gh", OsStr::new(&relative)), None);
        assert_eq!(find_program("gh", planted.as_os_str()), Some(planted.join("gh")));
    }

    #[test]
    fn nothing_is_opened_without_a_title_or_a_repository() {
        let bin = fake_gh("gh-empty-bin", "true");
        let repo = committed("gh-empty");

        assert_eq!(open_with(&bin, &repo, "  ", "body", false), Err("write a title first".to_string()));
        assert!(open_with(&bin, &empty_dir("gh-plain"), "work", "", false).is_err());
        assert_eq!(saved(&bin, "args"), "");
    }

    #[test]
    fn the_form_starts_with_the_last_subject_and_the_base_branch() {
        let repo = committed("gh-prefill");
        let remote = empty_dir("gh-prefill-remote");
        run(&remote, &["init", "-q", "--bare", "-b", "main"]);
        run(&repo, &["remote", "add", "origin", remote.to_str().expect("utf-8")]);
        run(&repo, &["push", "-q", "-u", "origin", "main"]);
        write(&repo, "b", "b\n");
        run(&repo, &["add", "-A"]);
        run(&repo, &["commit", "-q", "-m", "feat: the last one", "-m", "its body"]);

        let form = prefill(&repo, Running::default());

        assert_eq!(form, Ok(PrPrefill { title: "feat: the last one".to_string(), base: Some("main".to_string()) }));
    }

    #[test]
    fn without_a_commit_or_a_remote_there_is_less_to_offer() {
        let repo = init("gh-unborn");
        let offered = |title: &str| Ok(PrPrefill { title: title.to_string(), base: None });
        assert_eq!(prefill(&repo, Running::default()), offered(""));

        write(&repo, "a", "a\n");
        commit_all(&repo);

        assert_eq!(prefill(&repo, Running::default()), offered("commit"));
    }
}
