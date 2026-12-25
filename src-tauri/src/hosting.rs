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
/// What the list shows of each open one.
const GITHUB_LIST_FIELDS: &str = "number,title,headRefName,isDraft,statusCheckRollup,mergeable,reviewDecision,author,updatedAt,reviewRequests,reviews";
const GITHUB_ISSUE_FIELDS: &str = "number,title,author,assignees,updatedAt";
/// How many open requests or issues a list shows.
const LISTED: usize = 30;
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

    /// The arguments that read one request, as JSON: the one of that number, or
    /// else the one of the current branch.
    fn view_args(self, number: Option<u64>) -> Vec<String> {
        let (noun, format) = match self {
            Self::Github => ("pr", ["--json", GITHUB_FIELDS]),
            Self::Gitlab => ("mr", ["--output", "json"]),
        };
        let mut args = vec![noun.to_string(), "view".to_string()];
        args.extend(number.map(|number| number.to_string()));
        args.extend(format.map(str::to_string));
        args
    }

    /// The arguments that list the open requests, one more than is shown, so
    /// that the rest can be announced.
    fn list_args(self) -> Vec<String> {
        let limit = (LISTED + 1).to_string();
        let args: &[&str] = match self {
            Self::Github => &["pr", "list", "--state", "open", "--limit", &limit, "--json", GITHUB_LIST_FIELDS],
            Self::Gitlab => &["mr", "list", "--output", "json", "--per-page", &limit],
        };
        args.iter().map(ToString::to_string).collect()
    }

    /// Like `list_args`, for the open issues.
    fn issue_list_args(self) -> Vec<String> {
        let limit = (LISTED + 1).to_string();
        let args: &[&str] = match self {
            Self::Github => &["issue", "list", "--state", "open", "--limit", &limit, "--json", GITHUB_ISSUE_FIELDS],
            // `glab` lists only the open ones unless told otherwise.
            Self::Gitlab => &["issue", "list", "--output", "json", "--per-page", &limit],
        };
        args.iter().map(ToString::to_string).collect()
    }

    /// The arguments that read the address of one issue, as JSON.
    fn issue_view_args(self, number: u64) -> Vec<String> {
        let format = match self {
            Self::Github => ["--json", "url"],
            Self::Gitlab => ["--output", "json"],
        };
        let number = number.to_string();
        ["issue", "view", &number].into_iter().chain(format).map(str::to_string).collect()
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

/// What the reviewers of a request have decided.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Review {
    Approved,
    ChangesRequested,
    Required,
    /// Reviewers are on it and none has given a verdict.
    Pending,
}

/// Where one person or team stands on a request.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Verdict {
    Approved,
    ChangesRequested,
    Commented,
    Pending,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Reviewer {
    pub name: String,
    pub verdict: Verdict,
}

/// What a request has been told by its reviewers.
#[derive(Debug, PartialEq, Serialize)]
pub struct Reviews {
    /// The request as a whole: decided, waiting, or nothing to say.
    pub outcome: Option<Review>,
    pub reviewers: Vec<Reviewer>,
}

/// One of the open requests of the repository.
#[derive(Debug, PartialEq, Serialize)]
pub struct ListedRequest {
    pub number: u64,
    pub title: String,
    pub branch: String,
    pub draft: bool,
    pub checks: Option<Checks>,
    pub conflicts: bool,
    pub review: Option<Review>,
    pub author: String,
    /// When it last changed, as the service writes it (ISO 8601).
    #[serde(rename = "updatedAt")]
    pub updated_at: String,
    /// Those asked to review it and those who have.
    pub reviewers: Vec<String>,
}

/// One of the open issues of the repository.
#[derive(Debug, PartialEq, Serialize)]
pub struct ListedIssue {
    pub number: u64,
    pub title: String,
    pub author: String,
    pub assignees: Vec<String>,
    #[serde(rename = "updatedAt")]
    pub updated_at: String,
}

/// The open issues of the repository; `more` when not all of them are here.
#[derive(Debug, PartialEq, Serialize)]
pub struct IssueList {
    pub provider: Provider,
    pub issues: Vec<ListedIssue>,
    pub more: bool,
}

/// The open requests of the repository; `more` when not all of them are here.
#[derive(Debug, PartialEq, Serialize)]
pub struct PrList {
    pub provider: Provider,
    pub requests: Vec<ListedRequest>,
    pub more: bool,
}

fn string_of(value: &serde_json::Value, key: &str) -> Result<String, String> {
    let found = value.get(key).and_then(serde_json::Value::as_str);
    found.map(str::to_string).ok_or_else(|| format!("the tool's answer has no {key}"))
}

fn number_of(value: &serde_json::Value, key: &str) -> Result<u64, String> {
    let found = value.get(key).and_then(serde_json::Value::as_u64);
    found.ok_or_else(|| format!("the tool's answer has no {key}"))
}

/// How a person is named under `key`, empty when the tool does not say.
fn name_in(person: &serde_json::Value, key: &str) -> String {
    person.get(key).and_then(serde_json::Value::as_str).unwrap_or_default().to_string()
}

/// The names of a list of people or teams, `of` picking the one an item is about.
fn names(list: Option<&serde_json::Value>, of: impl Fn(&serde_json::Value) -> String) -> Vec<String> {
    let items = list.and_then(serde_json::Value::as_array).into_iter().flatten();
    items.map(of).filter(|name| !name.is_empty()).collect()
}

/// Those asked to review a GitHub request, then those who did, each once.
fn github_reviewers(request: &serde_json::Value) -> Vec<String> {
    // A person answers with `login`, a team with `name`.
    let mut found = names(request.get("reviewRequests"), |asked| {
        let login = name_in(asked, "login");
        if login.is_empty() { name_in(asked, "name") } else { login }
    });
    let author = name_in(&request["author"], "login");
    for name in names(request.get("reviews"), |review| name_in(&review["author"], "login")) {
        if name != author && !found.contains(&name) {
            found.push(name);
        }
    }
    found
}

fn github_decision(request: &serde_json::Value) -> Option<Review> {
    match request.get("reviewDecision").and_then(serde_json::Value::as_str) {
        Some("APPROVED") => Some(Review::Approved),
        Some("CHANGES_REQUESTED") => Some(Review::ChangesRequested),
        Some("REVIEW_REQUIRED") => Some(Review::Required),
        _ => None,
    }
}

/// Adds a reviewer, or moves one already there. A comment takes back no verdict.
fn stand(reviewers: &mut Vec<Reviewer>, name: String, verdict: Verdict) {
    if name.is_empty() {
        return;
    }
    match reviewers.iter_mut().find(|reviewer| reviewer.name == name) {
        Some(_) if verdict == Verdict::Commented => {}
        Some(reviewer) => reviewer.verdict = verdict,
        None => reviewers.push(Reviewer { name, verdict }),
    }
}

/// What the service decided, or else what the verdicts add up to: it decides only
/// where review is required. `on_it` says whether anybody was asked or gave a verdict.
fn outcome(decision: Option<Review>, reviewers: &[Reviewer], on_it: bool) -> Option<Review> {
    let said = |verdict| reviewers.iter().any(|reviewer| reviewer.verdict == verdict);
    match decision {
        Some(Review::Required) if on_it => Some(Review::Pending),
        Some(decided) => Some(decided),
        None if said(Verdict::ChangesRequested) => Some(Review::ChangesRequested),
        None if said(Verdict::Approved) => Some(Review::Approved),
        None => on_it.then_some(Review::Pending),
    }
}

/// The reviews come oldest first; whoever is asked again is pending once more.
fn github_reviews(request: &serde_json::Value) -> Reviews {
    let list = |key: &str| request.get(key).and_then(serde_json::Value::as_array).into_iter().flatten();
    let author = name_in(&request["author"], "login");
    let mut reviewers = Vec::new();
    for review in list("reviews") {
        let verdict = match review["state"].as_str() {
            Some("APPROVED") => Verdict::Approved,
            Some("CHANGES_REQUESTED") => Verdict::ChangesRequested,
            Some("COMMENTED") => Verdict::Commented,
            Some("DISMISSED") => Verdict::Pending,
            _ => continue,
        };
        let name = name_in(&review["author"], "login");
        // Answering the reviewers is not reviewing.
        if name != author {
            stand(&mut reviewers, name, verdict);
        }
    }
    for asked in list("reviewRequests") {
        // A person answers with `login`, a team with `name`.
        let login = name_in(asked, "login");
        let name = if login.is_empty() { name_in(asked, "name") } else { login };
        stand(&mut reviewers, name, Verdict::Pending);
    }
    // Whoever only commented, a bot included, is not on the request.
    let on_it = reviewers.iter().any(|reviewer| reviewer.verdict != Verdict::Commented);
    Reviews { outcome: outcome(github_decision(request), &reviewers, on_it), reviewers }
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
    /// Reads one item of the tool's list. GitLab's list says nothing of checks
    /// or reviews.
    fn parse_listed(self, value: &serde_json::Value) -> Result<ListedRequest, String> {
        let text = |key: &str| value.get(key).and_then(serde_json::Value::as_str);
        let flag = |key: &str| value.get(key).and_then(serde_json::Value::as_bool).unwrap_or(false);
        match self {
            Self::Github => Ok(ListedRequest {
                number: number_of(value, "number")?,
                title: string_of(value, "title")?,
                branch: string_of(value, "headRefName")?,
                draft: flag("isDraft"),
                checks: value.get("statusCheckRollup").and_then(github_checks),
                conflicts: text("mergeable") == Some("CONFLICTING"),
                review: github_reviews(value).outcome,
                author: name_in(&value["author"], "login"),
                updated_at: name_in(value, "updatedAt"),
                reviewers: github_reviewers(value),
            }),
            Self::Gitlab => Ok(ListedRequest {
                number: number_of(value, "iid")?,
                title: string_of(value, "title")?,
                branch: string_of(value, "source_branch")?,
                draft: flag("draft"),
                checks: None,
                conflicts: flag("has_conflicts"),
                review: None,
                author: name_in(&value["author"], "username"),
                updated_at: name_in(value, "updated_at"),
                reviewers: names(value.get("reviewers"), |person| name_in(person, "username")),
            }),
        }
    }

    fn parse_issue(self, value: &serde_json::Value) -> Result<ListedIssue, String> {
        let (number, login, updated) = match self {
            Self::Github => ("number", "login", "updatedAt"),
            Self::Gitlab => ("iid", "username", "updated_at"),
        };
        Ok(ListedIssue {
            number: number_of(value, number)?,
            title: string_of(value, "title")?,
            author: name_in(&value["author"], login),
            assignees: names(value.get("assignees"), |person| name_in(person, login)),
            updated_at: name_in(value, updated),
        })
    }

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
    view(running, search_path, cwd, None)
}

/// Asks for the request of `number`, or for that of the current branch.
fn view(running: &Running, search_path: &OsStr, cwd: &Path, number: Option<u64>) -> Result<PrView, String> {
    let root = repository(cwd)?.ok_or("not a git repository")?;
    let provider = provider_of(&root);
    let mut command = tool(provider, search_path)?;
    command.args(provider.view_args(number)).current_dir(root);
    match running.read(command, TIMEOUT) {
        Ok(said) => Ok(PrView { provider, request: Some(provider.parse(&said)?) }),
        Err(reason) if provider.says_none(&reason) => Ok(PrView { provider, request: None }),
        Err(reason) => Err(reason),
    }
}

/// Reviewers answer with their state, and whoever approved is listed apart,
/// asked to review or not.
fn gitlab_reviews(asked: &serde_json::Value, approvals: &serde_json::Value) -> Reviews {
    let list = |value: &serde_json::Value| value.as_array().cloned().unwrap_or_default();
    let mut reviewers = Vec::new();
    for reviewer in list(asked) {
        let verdict = match reviewer["state"].as_str() {
            Some("approved") => Verdict::Approved,
            Some("requested_changes") => Verdict::ChangesRequested,
            Some("reviewed") => Verdict::Commented,
            _ => Verdict::Pending,
        };
        stand(&mut reviewers, name_in(&reviewer["user"], "username"), verdict);
    }
    let approved_by = list(&approvals["approved_by"]);
    for approval in &approved_by {
        stand(&mut reviewers, name_in(&approval["user"], "username"), Verdict::Approved);
    }
    let decided = if reviewers.iter().any(|reviewer| reviewer.verdict == Verdict::ChangesRequested) {
        Some(Review::ChangesRequested)
    } else if approvals["approved"].as_bool() == Some(true) && !approved_by.is_empty() {
        // Without a rule to meet, GitLab calls approved what nobody has looked at.
        Some(Review::Approved)
    } else {
        approvals["approvals_left"].as_u64().filter(|left| *left > 0).map(|_| Review::Required)
    };
    // Everybody listed here was assigned or approved.
    let on_it = !reviewers.is_empty();
    Reviews { outcome: outcome(decided, &reviewers, on_it), reviewers }
}

/// The JSON that `provider`'s tool answers `args` with. It starts at the first of
/// `opens`; what comes before is a notice of the tool's own.
fn ask(
    running: &Running,
    search_path: &OsStr,
    root: &Path,
    provider: Provider,
    args: &[&str],
    opens: &[char],
) -> Result<serde_json::Value, String> {
    let mut command = tool(provider, search_path)?;
    command.args(args).current_dir(root);
    let said = running.read(command, TIMEOUT)?;
    let json = said.find(opens).map_or(said.as_str(), |start| &said[start..]);
    serde_json::from_str(json).map_err(|error| format!("cannot read the tool's answer: {error}"))
}

/// Asks who has reviewed the request of `number`, and what they said.
fn reviews(running: &Running, search_path: &OsStr, cwd: &Path, number: u64) -> Result<Reviews, String> {
    let root = repository(cwd)?.ok_or("not a git repository")?;
    let provider = provider_of(&root);
    let ask = |args: &[&str]| ask(running, search_path, &root, provider, args, &['{', '[']);
    match provider {
        Provider::Github => {
            let fields = "author,reviewDecision,reviewRequests,reviews";
            Ok(github_reviews(&ask(&["pr", "view", &number.to_string(), "--json", fields])?))
        }
        Provider::Gitlab => {
            let request = format!("projects/:id/merge_requests/{number}");
            let asked = ask(&["api", &format!("{request}/reviewers")])?;
            Ok(gitlab_reviews(&asked, &ask(&["api", &format!("{request}/approvals")])?))
        }
    }
}

/// The items of the JSON list the tool answers `args` with.
fn read_list(
    running: &Running,
    search_path: &OsStr,
    cwd: &Path,
    args: fn(Provider) -> Vec<String>,
) -> Result<(Provider, Vec<serde_json::Value>), String> {
    let root = repository(cwd)?.ok_or("not a git repository")?;
    let provider = provider_of(&root);
    let args = args(provider);
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let answer = ask(running, search_path, &root, provider, &args, &['['])?;
    let items = serde_json::from_value(answer).map_err(|error| format!("cannot read the tool's answer: {error}"))?;
    Ok((provider, items))
}

/// Asks the service's tool for the open requests of the repository.
fn list(running: &Running, search_path: &OsStr, cwd: &Path) -> Result<PrList, String> {
    let (provider, items) = read_list(running, search_path, cwd, Provider::list_args)?;
    let requests = items.iter().take(LISTED).map(|item| provider.parse_listed(item)).collect::<Result<_, _>>()?;
    Ok(PrList { provider, requests, more: items.len() > LISTED })
}

/// Asks the service's tool for the open issues of the repository.
fn issues(running: &Running, search_path: &OsStr, cwd: &Path) -> Result<IssueList, String> {
    let (provider, items) = read_list(running, search_path, cwd, Provider::issue_list_args)?;
    let issues = items.iter().take(LISTED).map(|item| provider.parse_issue(item)).collect::<Result<_, _>>()?;
    Ok(IssueList { provider, issues, more: items.len() > LISTED })
}

/// Shows the request's page. The address comes from the tool, never from the interface.
fn open_page(opener: &Path, running: &Running, search_path: &OsStr, cwd: &Path, number: Option<u64>) -> Result<(), String> {
    let request = view(running, search_path, cwd, number)?.request.ok_or("there is no such request")?;
    open_address(opener, &request.url)
}

/// Like `open_page`, for the issue of `number`.
fn open_issue_page(
    opener: &Path,
    running: &Running,
    search_path: &OsStr,
    cwd: &Path,
    number: u64,
) -> Result<(), String> {
    let root = repository(cwd)?.ok_or("not a git repository")?;
    let provider = provider_of(&root);
    let mut command = tool(provider, search_path)?;
    command.args(provider.issue_view_args(number)).current_dir(root);
    let said = running.read(command, TIMEOUT)?;
    let json = said.find('{').map_or(said.as_str(), |start| &said[start..]);
    let value: serde_json::Value =
        serde_json::from_str(json).map_err(|error| format!("cannot read the tool's answer: {error}"))?;
    let key = match provider {
        Provider::Github => "url",
        Provider::Gitlab => "web_url",
    };
    open_address(opener, &string_of(&value, key)?)
}

/// Hands a web address to the system, and nothing else.
fn open_address(opener: &Path, url: &str) -> Result<(), String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("there is no web address".to_string());
    }
    hand_to_system(opener, OsStr::new(url))
}

/// Opens a link of the terminal. Its output is not trusted, so only a whole web
/// address passes. Explorer takes a comma as the end of an argument.
fn show_link(opener: &Path, url: &str, explorer: bool) -> Result<(), String> {
    let host = url.split_once("://").map_or("", |(_, rest)| rest);
    if host.is_empty() || host.starts_with('/') || url.contains(|c: char| c.is_whitespace() || c.is_control() || c == '"') {
        return Err("there is no web address".to_string());
    }
    if explorer {
        return open_address(opener, &url.replace(',', "%2C"));
    }
    open_address(opener, url)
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
pub async fn pr_reviews(running: State<'_, Running>, manager: State<'_, PtyManager>, cwd: String, number: u64) -> Result<Reviews, String> {
    with_user_path(&running, &manager, move |running, search_path| reviews(running, search_path, Path::new(&cwd), number))
        .await?
}

#[tauri::command]
pub async fn pr_list(running: State<'_, Running>, manager: State<'_, PtyManager>, cwd: String) -> Result<PrList, String> {
    with_user_path(&running, &manager, move |running, search_path| list(running, search_path, Path::new(&cwd)))
        .await?
}

#[tauri::command]
pub async fn pr_open_page(
    running: State<'_, Running>,
    manager: State<'_, PtyManager>,
    cwd: String,
    number: Option<u64>,
) -> Result<(), String> {
    with_user_path(&running, &manager, move |running, search_path| {
        open_page(Path::new(SYSTEM_OPENER), running, search_path, Path::new(&cwd), number)
    })
    .await?
}

#[tauri::command]
pub async fn issue_list(running: State<'_, Running>, manager: State<'_, PtyManager>, cwd: String) -> Result<IssueList, String> {
    with_user_path(&running, &manager, move |running, search_path| issues(running, search_path, Path::new(&cwd)))
        .await?
}

#[tauri::command]
pub async fn issue_open_page(
    running: State<'_, Running>,
    manager: State<'_, PtyManager>,
    cwd: String,
    number: u64,
) -> Result<(), String> {
    with_user_path(&running, &manager, move |running, search_path| {
        open_issue_page(Path::new(SYSTEM_OPENER), running, search_path, Path::new(&cwd), number)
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

#[tauri::command]
pub async fn open_link(url: String) -> Result<(), String> {
    // Some openers stay until the browser closes, so the window must not wait for them.
    tauri::async_runtime::spawn_blocking(move || show_link(Path::new(SYSTEM_OPENER), &url, cfg!(windows)))
        .await
        .map_err(|error| error.to_string())?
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
    fn a_request_longer_than_a_log_is_read_whole_and_apart_from_notices() {
        let repo = committed("gh-view-long");
        let title = "x".repeat(70 * 1024);
        let bin = fake_gh("gh-view-long-bin", "echo '{notice} an update is out' >&2\ncat \"$here/view\"");
        fs::write(bin.join("view"), GITHUB_PR.replace("feat: panel", &title)).expect("write");

        let view = seen(&bin, &repo).expect("read");

        assert_eq!(view.request.map(|request| request.title), Some(title));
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

        open_page(&opener.join("opener"), &Running::default(), &path_with(&bin), &repo, None).expect("open");
        assert_eq!(saved(&opener, "args"), "https://github.com/me/site/pull/7\0");

        let none = fake_gh("gh-page-none", "echo 'no pull requests found' >&2\nexit 1");
        let unopened = fake("opener", "gh-page-unopened", "true");
        assert!(open_page(&unopened.join("opener"), &Running::default(), &path_with(&none), &repo, None).is_err());
        assert_eq!(saved(&unopened, "args"), "");
    }

    fn listed_from(bin: &Path, repo: &Path) -> Result<PrList, String> {
        list(&Running::default(), &path_with(bin), repo)
    }

    fn github_item(number: u64, rest: &str) -> String {
        format!(r#"{{"number":{number},"title":"t{number}","headRefName":"feature/{number}","isDraft":false{rest}}}"#)
    }

    #[test]
    fn the_open_pull_requests_are_listed_with_their_checks_conflicts_and_review() {
        let repo = committed("gh-list");
        let items = [
            github_item(9, r#","mergeable":"CONFLICTING","reviewDecision":"CHANGES_REQUESTED","statusCheckRollup":[{"conclusion":"FAILURE"}]"#),
            github_item(8, r#","mergeable":"MERGEABLE","reviewDecision":"APPROVED","statusCheckRollup":[{"conclusion":"SUCCESS"}]"#),
            github_item(7, r#","mergeable":"UNKNOWN","reviewDecision":"REVIEW_REQUIRED","statusCheckRollup":[]"#),
            github_item(6, r#","mergeable":"MERGEABLE","reviewDecision":"""#),
        ];
        let bin = fake_gh("gh-list-bin", &format!("printf '%s' '[{}]'", items.join(",")));

        let found = listed_from(&bin, &repo).expect("listed");

        assert_eq!(
            saved(&bin, "args"),
            "pr\0list\0--state\0open\0--limit\x0031\0--json\0number,title,headRefName,isDraft,statusCheckRollup,mergeable,reviewDecision,author,updatedAt,reviewRequests,reviews\0"
        );
        let row = |number: u64, checks, conflicts, review| ListedRequest {
            number,
            title: format!("t{number}"),
            branch: format!("feature/{number}"),
            draft: false,
            checks,
            conflicts,
            review,
            author: String::new(),
            updated_at: String::new(),
            reviewers: Vec::new(),
        };
        assert_eq!(
            found.requests,
            vec![
                row(9, Some(Checks::Failing), true, Some(Review::ChangesRequested)),
                row(8, Some(Checks::Passing), false, Some(Review::Approved)),
                row(7, None, false, Some(Review::Required)),
                row(6, None, false, None),
            ]
        );
        assert!(!found.more);
    }

    #[test]
    fn only_thirty_are_listed_and_the_rest_are_announced() {
        let repo = committed("gh-list-many");
        for (count, shown, more) in [(0, 0, false), (30, 30, false), (31, 30, true)] {
            let items: Vec<String> = (1..=count).map(|number| github_item(number, "")).collect();
            let bin = fake_gh(&format!("gh-list-many-{count}"), &format!("printf '%s' '[{}]'", items.join(",")));

            let found = listed_from(&bin, &repo).expect("listed");

            assert_eq!((found.requests.len(), found.more), (shown, more), "{count}");
        }
    }

    #[test]
    fn a_list_longer_than_a_log_is_read_whole_and_apart_from_notices() {
        let repo = committed("gh-list-long");
        let title = "x".repeat(8 * 1024);
        let items: Vec<String> = (1..=30)
            .map(|number| format!(r#"{{"number":{number},"title":"{title}","headRefName":"b","isDraft":false}}"#))
            .collect();
        let bin = fake_gh("gh-list-long-bin", "echo '[notice] an update is out' >&2\ncat \"$here/list\"");
        fs::write(bin.join("list"), format!("[{}]", items.join(","))).expect("write");

        let found = listed_from(&bin, &repo).expect("listed");

        assert_eq!((found.requests.len(), found.requests[0].number), (30, 1));
    }

    #[test]
    fn a_failure_to_list_is_told_as_it_is() {
        let repo = committed("gh-list-fails");
        let bin = fake_gh("gh-list-fails-bin", "echo 'not logged in' >&2\nexit 4");

        assert_eq!(listed_from(&bin, &repo), Err("not logged in".to_string()));
    }

    #[test]
    fn a_gitlab_repository_lists_its_merge_requests_from_glab() {
        let repo = committed("glab-list");
        run(&repo, &["remote", "add", "origin", "git@gitlab.com:group/site.git"]);
        let json = r#"[{"iid":3,"title":"work","source_branch":"feature/x","draft":true,"has_conflicts":true}]"#;
        let bin = fake("glab", "glab-list-bin", &format!("printf '%s' '{json}'"));

        let found = listed_from(&bin, &repo).expect("listed");

        assert_eq!(saved(&bin, "args"), "mr\0list\0--output\0json\0--per-page\x0031\0");
        assert_eq!(found.provider, Provider::Gitlab);
        assert_eq!(
            found.requests,
            vec![ListedRequest {
                number: 3,
                title: "work".to_string(),
                branch: "feature/x".to_string(),
                draft: true,
                checks: None,
                conflicts: true,
                review: None,
                author: String::new(),
                updated_at: String::new(),
                reviewers: Vec::new(),
            }]
        );
    }

    #[test]
    fn a_listed_request_is_opened_by_its_number() {
        let repo = committed("gh-page-number");
        let bin = fake_gh("gh-page-number-bin", &format!("printf '%s' '{GITHUB_PR}'"));
        let opener = fake("opener", "gh-page-number-opener", "true");

        open_page(&opener.join("opener"), &Running::default(), &path_with(&bin), &repo, Some(7)).expect("open");

        assert_eq!(saved(&bin, "args"), "pr\0view\x007\0--json\0number,title,state,isDraft,url,baseRefName,statusCheckRollup\0");
        assert_eq!(saved(&opener, "args"), "https://github.com/me/site/pull/7\0");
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

    #[test]
    fn a_listed_request_says_who_wrote_it_when_it_changed_and_who_reviews_it() {
        let repo = committed("gh-list-people");
        let item = github_item(
            5,
            r#","author":{"login":"ana"},"updatedAt":"2026-12-22T04:41:49Z","reviewRequests":[{"login":"bo"},{"name":"core","slug":"acme/core"}],"reviews":[{"author":{"login":"ana"}},{"author":{"login":"cy"}},{"author":{"login":"cy"}},{"author":{"login":"bo"}}]"#,
        );
        let bin = fake_gh("gh-list-people-bin", &format!("printf '%s' '[{item}]'"));

        let found = listed_from(&bin, &repo).expect("listed");

        let request = &found.requests[0];
        assert_eq!((request.author.as_str(), request.updated_at.as_str()), ("ana", "2026-12-22T04:41:49Z"));
        assert_eq!(request.reviewers, vec!["bo", "core", "cy"]);
    }

    fn issues_from(bin: &Path, repo: &Path) -> Result<IssueList, String> {
        issues(&Running::default(), &path_with(bin), repo)
    }

    #[test]
    fn the_open_issues_are_listed_from_gh() {
        let repo = committed("gh-issues");
        let json = r#"[{"number":38,"title":"prueba","author":{"login":"ana"},"assignees":[{"login":"bo"}],"updatedAt":"2026-12-22T04:39:33Z"}]"#;
        let bin = fake_gh("gh-issues-bin", &format!("printf '%s' '{json}'"));

        let found = issues_from(&bin, &repo).expect("listed");

        assert_eq!(saved(&bin, "args"), "issue\0list\0--state\0open\0--limit\x0031\0--json\0number,title,author,assignees,updatedAt\0");
        assert_eq!(
            found.issues,
            vec![ListedIssue {
                number: 38,
                title: "prueba".to_string(),
                author: "ana".to_string(),
                assignees: vec!["bo".to_string()],
                updated_at: "2026-12-22T04:39:33Z".to_string(),
            }]
        );
        assert!(!found.more);
    }

    #[test]
    fn the_open_issues_are_listed_from_glab() {
        let repo = committed("glab-issues");
        run(&repo, &["remote", "add", "origin", "git@gitlab.com:group/site.git"]);
        let json = r#"[{"iid":4,"title":"broken","author":{"username":"ana"},"assignees":[{"username":"bo"}],"updated_at":"2026-12-01T00:00:00Z"}]"#;
        let bin = fake("glab", "glab-issues-bin", &format!("printf '%s' '{json}'"));

        let found = issues_from(&bin, &repo).expect("listed");

        assert_eq!(saved(&bin, "args"), "issue\0list\0--output\0json\0--per-page\x0031\0");
        assert_eq!((found.issues[0].number, found.issues[0].author.as_str()), (4, "ana"));
        assert_eq!(found.issues[0].assignees, vec!["bo"]);
    }

    #[test]
    fn the_page_of_an_issue_is_opened_by_its_number() {
        let repo = committed("gh-issue-page");
        let bin = fake_gh("gh-issue-page-bin", r#"printf '%s' '{"url":"https://github.com/me/site/issues/38"}'"#);
        let opener = fake("opener", "gh-issue-page-opener", "true");

        open_issue_page(&opener.join("opener"), &Running::default(), &path_with(&bin), &repo, 38).expect("open");

        assert_eq!(saved(&bin, "args"), "issue\0view\x0038\0--json\0url\0");
        assert_eq!(saved(&opener, "args"), "https://github.com/me/site/issues/38\0");
    }

    #[test]
    fn opens_a_web_link_and_no_other_address() {
        let bin = fake("opener", "terminal-link", "true");
        let opener = bin.join("opener");
        show_link(&opener, "http://localhost:5173/a?b=1&c=2", false).expect("open");
        assert_eq!(saved(&bin, "args"), "http://localhost:5173/a?b=1&c=2\0");
        for refused in ["file:///etc/passwd", "javascript:alert(1)", "/Applications/Calculator.app", "-a", "", "http://", "https:///etc", "http://a b", "http://a\"b", "http://a\nb"] {
            assert!(show_link(&opener, refused, false).is_err(), "{refused}");
        }
        assert_eq!(saved(&bin, "args"), "http://localhost:5173/a?b=1&c=2\0");
    }

    #[test]
    fn keeps_explorer_from_splitting_a_link_at_its_commas() {
        let bin = fake("opener", "explorer-link", "true");
        show_link(&bin.join("opener"), "http://localhost/a,/e,b", true).expect("open");
        assert_eq!(saved(&bin, "args"), "http://localhost/a%2C/e%2Cb\0");
    }

    fn reviewed_from(bin: &Path, repo: &Path) -> Result<Reviews, String> {
        reviews(&Running::default(), &path_with(bin), repo, 7)
    }

    fn reviewer(name: &str, verdict: Verdict) -> Reviewer {
        Reviewer { name: name.to_string(), verdict }
    }

    fn review_by(login: &str, state: &str) -> String {
        format!(r#"{{"author":{{"login":"{login}"}},"state":"{state}"}}"#)
    }

    #[test]
    fn each_reviewer_of_a_pull_request_stands_where_their_last_word_left_them() {
        let repo = committed("gh-reviews");
        let said = [
            ("ana", "CHANGES_REQUESTED"),
            ("ana", "APPROVED"),
            ("ana", "COMMENTED"),
            ("bo", "APPROVED"),
            ("cy", "APPROVED"),
            ("cy", "DISMISSED"),
            ("di", "COMMENTED"),
            ("me", "COMMENTED"),
            ("eve", "CHANGES_REQUESTED"),
            ("fay", "PENDING"),
        ]
        .map(|(login, state)| review_by(login, state))
        .join(",");
        let json = format!(
            r#"{{"author":{{"login":"me"}},"reviewDecision":"CHANGES_REQUESTED","reviewRequests":[{{"__typename":"User","login":"bo"}},{{"__typename":"Team","name":"backend"}}],"reviews":[{said}]}}"#
        );
        let bin = fake_gh("gh-reviews-bin", &format!("printf '%s' '{json}'"));

        let found = reviewed_from(&bin, &repo).expect("read");

        assert_eq!(saved(&bin, "args"), "pr\0view\x007\0--json\0author,reviewDecision,reviewRequests,reviews\0");
        assert_eq!(found.outcome, Some(Review::ChangesRequested));
        assert_eq!(
            found.reviewers,
            [
                reviewer("ana", Verdict::Approved),
                reviewer("bo", Verdict::Pending),
                reviewer("cy", Verdict::Pending),
                reviewer("di", Verdict::Commented),
                reviewer("eve", Verdict::ChangesRequested),
                reviewer("backend", Verdict::Pending),
            ]
        );
    }

    #[test]
    fn an_approval_is_told_even_where_no_review_is_required() {
        let repo = committed("gh-reviews-free");
        let json = format!(r#"{{"reviewDecision":"","reviewRequests":[],"reviews":[{}]}}"#, review_by("ana", "APPROVED"));
        let bin = fake_gh("gh-reviews-free-bin", &format!("printf '%s' '{json}'"));

        let found = reviewed_from(&bin, &repo).expect("read");

        assert_eq!(found, Reviews { outcome: Some(Review::Approved), reviewers: vec![reviewer("ana", Verdict::Approved)] });
    }

    /// A GitLab repository and a `glab` that answers each of the two questions.
    fn glab_reviews(name: &str, reviewers: &str, approvals: &str) -> (PathBuf, PathBuf) {
        let repo = committed(name);
        run(&repo, &["remote", "add", "origin", "git@gitlab.com:group/site.git"]);
        let answer = format!(
            "echo \"$@\" >> \"$here/calls\"\ncase \"$2\" in\n*/reviewers) {reviewers} ;;\n*/approvals) {approvals} ;;\nesac"
        );
        (repo, fake("glab", &format!("{name}-bin"), &answer))
    }

    fn json(said: &str) -> String {
        format!("printf '%s' '{said}'")
    }

    #[test]
    fn a_gitlab_repository_reads_its_reviewers_and_approvals_from_glab() {
        let reviewers = [
            ("ana", "approved"),
            ("eve", "requested_changes"),
            ("di", "reviewed"),
            ("bo", "unreviewed"),
            ("cy", "unapproved"),
            ("fay", "review_started"),
        ]
        .map(|(name, state)| format!(r#"{{"user":{{"username":"{name}"}},"state":"{state}"}}"#))
        .join(",");
        let approvals = r#"{"approved":false,"approvals_left":1,"approved_by":[{"user":{"username":"ana"}},{"user":{"username":"gus"}}]}"#;
        let notice = format!("echo 'a new version of glab is out'\n{}", json(&format!("[{reviewers}]")));
        let (repo, bin) = glab_reviews("glab-reviews", &notice, &json(approvals));

        let found = reviewed_from(&bin, &repo).expect("read");

        assert_eq!(
            saved(&bin, "calls"),
            "api projects/:id/merge_requests/7/reviewers\napi projects/:id/merge_requests/7/approvals\n"
        );
        assert_eq!(found.outcome, Some(Review::ChangesRequested));
        assert_eq!(
            found.reviewers,
            [
                reviewer("ana", Verdict::Approved),
                reviewer("eve", Verdict::ChangesRequested),
                reviewer("di", Verdict::Commented),
                reviewer("bo", Verdict::Pending),
                reviewer("cy", Verdict::Pending),
                reviewer("fay", Verdict::Pending),
                reviewer("gus", Verdict::Approved),
            ]
        );
    }

    #[test]
    fn a_merge_request_is_approved_only_when_somebody_approved_it() {
        let decided = |name: &str, approvals: &str| {
            let (repo, bin) = glab_reviews(name, &json("[]"), &json(approvals));
            reviewed_from(&bin, &repo).map(|found| found.outcome)
        };

        assert_eq!(decided("glab-approved", r#"{"approved":true,"approved_by":[{"user":{"username":"ana"}}]}"#), Ok(Some(Review::Approved)));
        assert_eq!(decided("glab-no-rule", r#"{"approved":true,"approved_by":[]}"#), Ok(None));
        assert_eq!(decided("glab-required", r#"{"approved":false,"approvals_left":2,"approved_by":[]}"#), Ok(Some(Review::Required)));
    }

    #[test]
    fn half_of_what_gitlab_says_is_not_shown() {
        let (repo, bin) = glab_reviews("glab-half", &json("[]"), "echo '403 Forbidden' >&2\nexit 1");

        assert_eq!(reviewed_from(&bin, &repo), Err("403 Forbidden".to_string()));
    }

    #[test]
    fn a_listed_request_sums_up_its_reviews_where_github_decides_nothing() {
        let listed = |rest: &str| {
            let item = github_item(5, &format!(r#","author":{{"login":"me"}},"reviewDecision":""{rest}"#));
            Provider::Github.parse_listed(&serde_json::from_str(&item).expect("json")).map(|request| request.review)
        };
        let said = |reviews: &[String]| format!(r#","reviews":[{}]"#, reviews.join(","));

        assert_eq!(listed(""), Ok(None));
        assert_eq!(listed(&said(&[review_by("me", "COMMENTED")])), Ok(None));
        assert_eq!(listed(r#","reviewRequests":[{"login":"ana"}]"#), Ok(Some(Review::Pending)));
        // A comment, a bot's included, puts nobody on the request.
        assert_eq!(listed(&said(&[review_by("di", "COMMENTED")])), Ok(None));
        assert_eq!(listed(&said(&[review_by("ana", "DISMISSED")])), Ok(Some(Review::Pending)));
        assert_eq!(listed(&said(&[review_by("ana", "APPROVED"), review_by("ana", "COMMENTED")])), Ok(Some(Review::Approved)));
        let split = said(&[review_by("ana", "APPROVED"), review_by("eve", "CHANGES_REQUESTED")]);
        assert_eq!(listed(&split), Ok(Some(Review::ChangesRequested)));
    }

    #[test]
    fn a_required_review_is_pending_once_somebody_is_on_it() {
        let listed = |rest: &str| {
            let item = github_item(5, &format!(r#","reviewDecision":"REVIEW_REQUIRED"{rest}"#));
            Provider::Github.parse_listed(&serde_json::from_str(&item).expect("json")).map(|request| request.review)
        };

        assert_eq!(listed(""), Ok(Some(Review::Required)));
        assert_eq!(listed(&format!(r#","reviews":[{}]"#, review_by("di", "COMMENTED"))), Ok(Some(Review::Required)));
        assert_eq!(listed(r#","reviewRequests":[{"login":"ana"}]"#), Ok(Some(Review::Pending)));
        assert_eq!(listed(&format!(r#","reviews":[{}]"#, review_by("ana", "APPROVED"))), Ok(Some(Review::Pending)));
    }

    #[test]
    fn whoever_is_assigned_to_a_merge_request_makes_it_pending() {
        let summed = |name: &str, approvals: &str| {
            let reviewers = r#"[{"user":{"username":"di"},"state":"reviewed"}]"#;
            let (repo, bin) = glab_reviews(name, &json(reviewers), &json(approvals));
            reviewed_from(&bin, &repo).map(|found| found.outcome)
        };

        assert_eq!(summed("glab-commented", r#"{"approved":true,"approved_by":[]}"#), Ok(Some(Review::Pending)));
        assert_eq!(summed("glab-short", r#"{"approved":false,"approvals_left":1,"approved_by":[]}"#), Ok(Some(Review::Pending)));
    }
}
