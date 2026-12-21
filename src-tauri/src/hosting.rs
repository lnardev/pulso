//! Talks to the services that host the code through their own command line
//! tools: GitHub's `gh` and GitLab's `glab`.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::git::{repository, text};
use crate::git_actions::{login_path, Repo};
use crate::ide::{hand_to_system, SYSTEM_OPENER};
use crate::process::Running;
use crate::pty::PtyManager;

/// What the panel shows of a pull request, as `gh` names it.
const GITHUB_FIELDS: &str = "number,title,state,isDraft,url,baseRefName,statusCheckRollup";
const TIMEOUT: Duration = Duration::from_secs(120);
/// A check that takes longer than this is told as not connected.
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Github,
    Gitlab,
}

impl Provider {
    fn program(self) -> &'static str {
        match self {
            Self::Github => "gh",
            Self::Gitlab => "glab",
        }
    }

    fn install_page(self) -> &'static str {
        match self {
            Self::Github => "https://cli.github.com",
            Self::Gitlab => "https://gitlab.com/gitlab-org/cli#installation",
        }
    }

    /// What keeps the tool from stopping to ask something.
    fn quiet(self) -> [(&'static str, &'static str); 2] {
        match self {
            Self::Github => [("GH_PROMPT_DISABLED", "1"), ("GH_NO_UPDATE_NOTIFIER", "1")],
            Self::Gitlab => [("NO_PROMPT", "1"), ("GLAB_CHECK_UPDATE", "false")],
        }
    }

    /// The arguments that open a request, its description read from standard input.
    fn create_args(self, title: &str) -> Vec<&str> {
        match self {
            Self::Github => vec!["pr", "create", "--title", title, "--body-file", "-"],
            Self::Gitlab => vec!["mr", "create", "--title", title, "--description-file", "-", "--yes"],
        }
    }

    /// The arguments that read the request of the current branch, as JSON.
    fn view_args(self) -> [&'static str; 4] {
        match self {
            Self::Github => ["pr", "view", "--json", GITHUB_FIELDS],
            Self::Gitlab => ["mr", "view", "--output", "json"],
        }
    }

    /// Whether the tool said, in `reason`, that the branch has no request yet.
    fn says_none(self, reason: &str) -> bool {
        let reason = reason.to_ascii_lowercase();
        match self {
            Self::Github => reason.contains("no pull requests found"),
            Self::Gitlab => reason.contains("no open merge request"),
        }
    }

    /// The one a remote address belongs to: GitLab when its host is named so,
    /// GitHub for anything else.
    fn of_address(address: &str) -> Self {
        let rest = address.split_once("://").map_or(address, |(_, rest)| rest);
        let authority = rest.split('/').next().unwrap_or_default();
        let host = authority.rsplit('@').next().unwrap_or_default();
        let host = host.split(':').next().unwrap_or_default();
        if host.to_ascii_lowercase().contains("gitlab") {
            Self::Gitlab
        } else {
            Self::Github
        }
    }
}

fn provider_of(cwd: &Path) -> Provider {
    // Without an `origin` there is nothing to read, and `gh` then says what is missing.
    let address = text(cwd, &["remote", "get-url", "origin"]).unwrap_or_default();
    Provider::of_address(address.trim())
}

/// What the form of a new request starts with.
#[derive(Debug, PartialEq, Serialize)]
pub struct PrPrefill {
    /// The subject of the last commit.
    pub title: String,
    /// The branch `origin` merges into, when it can be told.
    pub base: Option<String>,
    pub provider: Provider,
}

fn prefill(cwd: &Path, running: Running) -> Result<PrPrefill, String> {
    let repo = Repo::open(cwd, running)?;
    // A repository without commits has no subject to offer.
    let subject = text(cwd, &["log", "-1", "--no-show-signature", "--format=%s"]).unwrap_or_default();
    Ok(PrPrefill {
        title: subject.trim_end().to_string(),
        base: repo.base_branch().ok(),
        provider: provider_of(cwd),
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum RequestState {
    Open,
    Merged,
    Closed,
}

/// How the automatic checks of a request stand.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Checks {
    Passing,
    Failing,
    Pending,
}

/// A pull or merge request, the same whichever service holds it.
#[derive(Debug, PartialEq, Serialize)]
pub struct PullRequest {
    pub number: u64,
    pub title: String,
    pub state: RequestState,
    pub draft: bool,
    pub url: String,
    pub base: String,
    pub checks: Option<Checks>,
}

/// The request of the current branch: `None` when it has not got one yet.
#[derive(Debug, PartialEq, Serialize)]
pub struct PrView {
    pub provider: Provider,
    pub request: Option<PullRequest>,
}

fn string_of(value: &serde_json::Value, key: &str) -> Result<String, String> {
    let found = value.get(key).and_then(serde_json::Value::as_str);
    found.map(str::to_string).ok_or_else(|| format!("the tool's answer has no {key}"))
}

fn number_of(value: &serde_json::Value, key: &str) -> Result<u64, String> {
    let found = value.get(key).and_then(serde_json::Value::as_u64);
    found.ok_or_else(|| format!("the tool's answer has no {key}"))
}

/// Failing if one check failed, pending if one has not ended, passing otherwise.
fn github_checks(rollup: &serde_json::Value) -> Option<Checks> {
    let items = rollup.as_array().filter(|items| !items.is_empty())?;
    let mut pending = false;
    for item in items {
        let text = |key: &str| item.get(key).and_then(serde_json::Value::as_str).unwrap_or_default();
        // A check run answers with `conclusion`, a status context with `state`.
        let verdict = if text("conclusion").is_empty() { text("state") } else { text("conclusion") };
        match verdict {
            "FAILURE" | "ERROR" | "TIMED_OUT" | "CANCELLED" | "STARTUP_FAILURE" | "ACTION_REQUIRED" => return Some(Checks::Failing),
            "SUCCESS" | "NEUTRAL" | "SKIPPED" => {}
            _ => pending = true,
        }
    }
    Some(if pending { Checks::Pending } else { Checks::Passing })
}

fn gitlab_checks(request: &serde_json::Value) -> Option<Checks> {
    match request.get("head_pipeline")?.get("status")?.as_str()? {
        "success" => Some(Checks::Passing),
        "failed" | "canceled" => Some(Checks::Failing),
        "skipped" => None,
        _ => Some(Checks::Pending),
    }
}

impl Provider {
    /// Reads what the tool answered, which may be preceded by a notice of its own.
    fn parse(self, said: &str) -> Result<PullRequest, String> {
        let json = said.find('{').map_or(said, |start| &said[start..]);
        let value: serde_json::Value = serde_json::from_str(json).map_err(|error| format!("cannot read the tool's answer: {error}"))?;
        match self {
            Self::Github => Ok(PullRequest {
                number: number_of(&value, "number")?,
                title: string_of(&value, "title")?,
                state: match string_of(&value, "state")?.as_str() {
                    "MERGED" => RequestState::Merged,
                    "CLOSED" => RequestState::Closed,
                    _ => RequestState::Open,
                },
                draft: value.get("isDraft").and_then(serde_json::Value::as_bool).unwrap_or(false),
                url: string_of(&value, "url")?,
                base: string_of(&value, "baseRefName")?,
                checks: value.get("statusCheckRollup").and_then(github_checks),
            }),
            Self::Gitlab => Ok(PullRequest {
                number: number_of(&value, "iid")?,
                title: string_of(&value, "title")?,
                state: match string_of(&value, "state")?.as_str() {
                    "merged" => RequestState::Merged,
                    "closed" | "locked" => RequestState::Closed,
                    _ => RequestState::Open,
                },
                draft: value.get("draft").and_then(serde_json::Value::as_bool).unwrap_or(false),
                url: string_of(&value, "web_url")?,
                base: string_of(&value, "target_branch")?,
                checks: gitlab_checks(&value),
            }),
        }
    }
}

/// Asks the service's tool for the request of the current branch.
fn current(running: &Running, search_path: &OsStr, cwd: &Path) -> Result<PrView, String> {
    let root = repository(cwd)?.ok_or("not a git repository")?;
    let provider = provider_of(&root);
    let mut command = tool(provider, search_path)?;
    command.args(provider.view_args()).current_dir(root);
    match running.run(command, None, TIMEOUT) {
        Ok(said) => Ok(PrView { provider, request: Some(provider.parse(&said)?) }),
        Err(reason) if provider.says_none(&reason) => Ok(PrView { provider, request: None }),
        Err(reason) => Err(reason),
    }
}

/// Shows the request's page. The address comes from the tool, never from the interface.
fn open_page(opener: &Path, running: &Running, search_path: &OsStr, cwd: &Path) -> Result<(), String> {
    let request = current(running, search_path, cwd)?.request.ok_or("this branch has no request yet")?;
    if !request.url.starts_with("https://") && !request.url.starts_with("http://") {
        return Err("the request has no web address".to_string());
    }
    hand_to_system(opener, OsStr::new(&request.url))
}

/// The first runnable `program` of an absolute entry: a relative one would be
/// looked for inside the repository.
fn find_program(program: &str, search_path: &OsStr) -> Option<PathBuf> {
    std::env::split_paths(search_path)
        .filter(|folder| folder.is_absolute())
        .map(|folder| folder.join(format!("{program}{}", std::env::consts::EXE_SUFFIX)))
        .find(|found| is_runnable(found))
}

#[cfg(unix)]
fn is_runnable(file: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    file.metadata()
        .is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
}

/// Windows has no execute bit: the extension is what makes a file runnable.
#[cfg(windows)]
fn is_runnable(file: &Path) -> bool {
    file.is_file()
}

/// The provider's tool, found on the PATH and kept from asking anything.
fn tool(provider: Provider, search_path: &OsStr) -> Result<Command, String> {
    let program = provider.program();
    let found = find_program(program, search_path)
        .ok_or_else(|| format!("{program} is not installed or not on your PATH"))?;
    let mut command = Command::new(found);
    command
        .envs(provider.quiet())
        .env("PATH", search_path)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE");
    Ok(command)
}

/// Opens a pull or merge request for the current branch and returns what the
/// tool says, the address of the new request included. Nothing goes through a shell.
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
    let provider = provider_of(&root);
    let mut command = tool(provider, search_path)?;
    command
        .args(provider.create_args(title))
        .args(draft.then_some("--draft"))
        .current_dir(root);
    running.run(command, Some(body.as_bytes().to_vec()), TIMEOUT)
}

/// How a service stands, as its own tool tells it.
#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Connection {
    Connected,
    /// What the tool answered, which says how to sign in.
    NotConnected { reason: String },
    NotInstalled,
}

fn connection(provider: Provider, search_path: &OsStr, running: &Running) -> Connection {
    let Ok(mut command) = tool(provider, search_path) else {
        return Connection::NotInstalled;
    };
    // Away from any repository, so the tool checks the account it uses by default.
    if let Some(home) = std::env::home_dir() {
        command.current_dir(home);
    }
    command.args(["auth", "status"]);
    match running.run(command, None, CHECK_TIMEOUT) {
        Ok(_) => Connection::Connected,
        Err(reason) => Connection::NotConnected { reason },
    }
}

/// The address is chosen here, so the interface cannot send the system anywhere else.
fn show_install_page(opener: &Path, provider: Provider) -> Result<(), String> {
    hand_to_system(opener, OsStr::new(provider.install_page()))
}

/// Runs `work` off the interface's thread, with the PATH of the user's login shell.
async fn with_user_path<T: Send + 'static>(
    running: &Running,
    manager: &PtyManager,
    work: impl FnOnce(&Running, &OsStr) -> T + Send + 'static,
) -> Result<T, String> {
    let (running, shell) = (running.clone(), manager.default_shell().to_string());
    tauri::async_runtime::spawn_blocking(move || {
        let search_path = login_path(&shell, &running)
            .map(OsString::from)
            .or_else(|| std::env::var_os("PATH"))
            .unwrap_or_default();
        work(&running, &search_path)
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn pr_prefill(running: State<'_, Running>, cwd: String) -> Result<PrPrefill, String> {
    prefill(Path::new(&cwd), running.inner().clone())
}

/// Waits for the network, like the two commands below that run a tool.
#[tauri::command]
pub async fn pr_create(
    running: State<'_, Running>,
    manager: State<'_, PtyManager>,
    cwd: String,
    title: String,
    body: String,
    draft: bool,
) -> Result<String, String> {
    with_user_path(&running, &manager, move |running, search_path| {
        create(running, search_path, Path::new(&cwd), &title, &body, draft)
    })
    .await?
}

/// Waits for the network, like `pr_create`.
#[tauri::command]
pub async fn pr_current(running: State<'_, Running>, manager: State<'_, PtyManager>, cwd: String) -> Result<PrView, String> {
    with_user_path(&running, &manager, move |running, search_path| current(running, search_path, Path::new(&cwd)))
        .await?
}

#[tauri::command]
pub async fn pr_open_page(running: State<'_, Running>, manager: State<'_, PtyManager>, cwd: String) -> Result<(), String> {
    with_user_path(&running, &manager, move |running, search_path| {
        open_page(Path::new(SYSTEM_OPENER), running, search_path, Path::new(&cwd))
    })
    .await?
}

#[tauri::command]
pub async fn integration_status(
    running: State<'_, Running>,
    manager: State<'_, PtyManager>,
    provider: Provider,
) -> Result<Connection, String> {
    with_user_path(&running, &manager, move |running, search_path| {
        connection(provider, search_path, running)
    })
    .await
}

#[tauri::command(async)]
pub fn open_install_page(provider: Provider) -> Result<(), String> {
    show_install_page(Path::new(SYSTEM_OPENER), provider)
}

// These rely on Unix programs and permissions.
#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::git::tests::{commit_all, committed, empty_dir, init, run, write};
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;

    /// A folder to put on the PATH, holding a `program` that saves what it is
    /// given next to itself and then runs `answer`.
    fn fake(program: &str, name: &str, answer: &str) -> PathBuf {
        let bin = empty_dir(name);
        let script = format!(
            "#!/bin/sh\nhere=$(dirname \"$0\")\nprintf '%s\\0' \"$@\" > \"$here/args\"\n\
             cat > \"$here/stdin\"\npwd > \"$here/cwd\"\n\
             printf '%s' \"$GH_PROMPT_DISABLED$NO_PROMPT\" > \"$here/prompts\"\n{answer}\n"
        );
        fs::write(bin.join(program), script).expect("write");
        fs::set_permissions(bin.join(program), fs::Permissions::from_mode(0o755)).expect("chmod");
        bin
    }

    fn fake_gh(name: &str, answer: &str) -> PathBuf {
        fake("gh", name, answer)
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

        assert_eq!(form, Ok(PrPrefill { title: "feat: the last one".to_string(), base: Some("main".to_string()), provider: Provider::Github }));
    }

    #[test]
    fn without_a_commit_or_a_remote_there_is_less_to_offer() {
        let repo = init("gh-unborn");
        let offered = |title: &str| Ok(PrPrefill { title: title.to_string(), base: None, provider: Provider::Github });
        assert_eq!(prefill(&repo, Running::default()), offered(""));

        write(&repo, "a", "a\n");
        commit_all(&repo);

        assert_eq!(prefill(&repo, Running::default()), offered("commit"));
    }

    #[test]
    fn the_service_is_read_from_the_host_of_the_origin_address() {
        for (address, expected) in [
            ("git@github.com:me/site.git", Provider::Github),
            ("git@gitlab.com:group/site.git", Provider::Gitlab),
            ("https://user:secret@GitLab.example.com/group/site", Provider::Gitlab),
            ("ssh://git@gitlab.example.com:2222/group/site", Provider::Gitlab),
            ("https://github.com/me/gitlab-tools.git", Provider::Github),
            ("git@github.com:gitlab/site.git", Provider::Github),
            ("/srv/git/gitlab/site.git", Provider::Github),
            ("", Provider::Github),
        ] {
            assert_eq!(Provider::of_address(address), expected, "{address}");
        }
    }

    #[test]
    fn a_gitlab_repository_gets_a_merge_request_from_glab() {
        let repo = committed("glab-create");
        run(&repo, &["remote", "add", "origin", "git@gitlab.com:group/site.git"]);
        let bin = fake("glab", "glab-create-bin", "echo https://gitlab.com/group/site/-/merge_requests/3");
        // A lone "-" would open an editor if it were passed as an argument.
        let body = "-";

        let said = open_with(&bin, &repo, "work", body, true);

        assert_eq!(said, Ok("https://gitlab.com/group/site/-/merge_requests/3".to_string()));
        assert_eq!(saved(&bin, "args"), "mr\0create\0--title\0work\0--description-file\0-\0--yes\0--draft\0");
        assert_eq!(saved(&bin, "stdin"), body);
        assert_eq!(saved(&bin, "prompts"), "1");
        assert_eq!(prefill(&repo, Running::default()).map(|form| form.provider), Ok(Provider::Gitlab));
    }

    #[test]
    fn a_tool_is_connected_only_when_its_own_check_passes() {
        let check = |provider, path: &OsStr| connection(provider, path, &Running::default());
        let inside = fake("gh", "status-in", "echo Logged in as me");
        assert_eq!(check(Provider::Github, &path_with(&inside)), Connection::Connected);
        assert_eq!(saved(&inside, "args"), "auth\0status\0");
        assert_eq!(saved(&inside, "prompts"), "1");

        let outside = fake("glab", "status-out", "echo 'not logged in' >&2\nexit 1");
        let refused = Connection::NotConnected { reason: "not logged in".to_string() };
        assert_eq!(check(Provider::Gitlab, &path_with(&outside)), refused);

        let nothing = empty_dir("status-none");
        assert_eq!(check(Provider::Gitlab, nothing.as_os_str()), Connection::NotInstalled);
    }

    const GITHUB_PR: &str = r#"{"number":7,"title":"feat: panel","state":"OPEN","isDraft":true,"url":"https://github.com/me/site/pull/7","baseRefName":"main","statusCheckRollup":[{"conclusion":"SUCCESS","status":"COMPLETED"},{"conclusion":"","status":"IN_PROGRESS"}]}"#;

    fn seen(bin: &Path, repo: &Path) -> Result<PrView, String> {
        current(&Running::default(), &path_with(bin), repo)
    }

    #[test]
    fn the_open_pull_request_of_the_branch_is_read_from_gh() {
        let repo = committed("gh-view");
        let bin = fake_gh("gh-view-bin", &format!("printf '%s' '{GITHUB_PR}'"));

        let view = seen(&bin, &repo).expect("read");

        assert_eq!(saved(&bin, "args"), "pr\0view\0--json\0number,title,state,isDraft,url,baseRefName,statusCheckRollup\0");
        assert_eq!(saved(&bin, "prompts"), "1");
        assert_eq!(view.provider, Provider::Github);
        assert_eq!(
            view.request,
            Some(PullRequest {
                number: 7,
                title: "feat: panel".to_string(),
                state: RequestState::Open,
                draft: true,
                url: "https://github.com/me/site/pull/7".to_string(),
                base: "main".to_string(),
                checks: Some(Checks::Pending),
            })
        );
    }

    #[test]
    fn a_branch_without_a_request_is_not_an_error() {
        let repo = committed("gh-none");
        let bin = fake_gh("gh-none-bin", "echo 'no pull requests found for branch \"x\"' >&2\nexit 1");

        assert_eq!(seen(&bin, &repo), Ok(PrView { provider: Provider::Github, request: None }));
    }

    #[test]
    fn any_other_failure_of_the_tool_is_told_as_it_is() {
        let repo = committed("gh-view-fails");
        let bin = fake_gh("gh-view-fails-bin", "echo 'To get started with GitHub CLI, please run:  gh auth login' >&2\nexit 4");

        assert_eq!(seen(&bin, &repo), Err("To get started with GitHub CLI, please run:  gh auth login".to_string()));
    }

    #[test]
    fn the_checks_of_github_are_failing_if_one_failed_and_passing_only_when_all_did() {
        let checks = |rollup: &str| github_checks(&serde_json::from_str(rollup).expect("json"));

        assert_eq!(checks("[]"), None);
        assert_eq!(checks(r#"[{"conclusion":"SUCCESS"},{"conclusion":"SKIPPED"},{"state":"SUCCESS"}]"#), Some(Checks::Passing));
        assert_eq!(checks(r#"[{"conclusion":"SUCCESS"},{"conclusion":"FAILURE"},{"conclusion":""}]"#), Some(Checks::Failing));
        assert_eq!(checks(r#"[{"conclusion":"SUCCESS"},{"state":"PENDING"}]"#), Some(Checks::Pending));
    }

    #[test]
    fn a_gitlab_repository_reads_its_merge_request_from_glab() {
        let repo = committed("glab-view");
        run(&repo, &["remote", "add", "origin", "git@gitlab.com:group/site.git"]);
        let json = r#"{"iid":3,"title":"work","state":"merged","draft":false,"web_url":"https://gitlab.com/group/site/-/merge_requests/3","target_branch":"main","head_pipeline":{"status":"failed"}}"#;
        let bin = fake("glab", "glab-view-bin", &format!("printf '%s' '{json}'"));

        let view = seen(&bin, &repo).expect("read");

        assert_eq!(saved(&bin, "args"), "mr\0view\0--output\0json\0");
        assert_eq!(
            view.request,
            Some(PullRequest {
                number: 3,
                title: "work".to_string(),
                state: RequestState::Merged,
                draft: false,
                url: "https://gitlab.com/group/site/-/merge_requests/3".to_string(),
                base: "main".to_string(),
                checks: Some(Checks::Failing),
            })
        );
        let waiting = fake("glab", "glab-none-bin", "echo 'no open merge request available for \"x\"' >&2\nexit 1");
        assert_eq!(seen(&waiting, &repo).map(|view| view.request), Ok(None));
    }

    #[test]
    fn the_page_of_the_request_is_opened_by_the_system_and_only_when_there_is_one() {
        let repo = committed("gh-page");
        let bin = fake_gh("gh-page-bin", &format!("printf '%s' '{GITHUB_PR}'"));
        let opener = fake("opener", "gh-page-opener", "true");

        open_page(&opener.join("opener"), &Running::default(), &path_with(&bin), &repo).expect("open");
        assert_eq!(saved(&opener, "args"), "https://github.com/me/site/pull/7\0");

        let none = fake_gh("gh-page-none", "echo 'no pull requests found' >&2\nexit 1");
        let unopened = fake("opener", "gh-page-unopened", "true");
        assert!(open_page(&unopened.join("opener"), &Running::default(), &path_with(&none), &repo).is_err());
        assert_eq!(saved(&unopened, "args"), "");
    }

    #[test]
    fn each_service_sends_to_its_own_install_page() {
        let bin = fake("opener", "install-page", "true");

        for (provider, page) in [
            (Provider::Github, "https://cli.github.com"),
            (Provider::Gitlab, "https://gitlab.com/gitlab-org/cli#installation"),
        ] {
            show_install_page(&bin.join("opener"), provider).expect("open");
            assert_eq!(saved(&bin, "args"), format!("{page}\0"));
        }
    }
}
