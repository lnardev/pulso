import type { Todo } from "./todo";
import { getVersion } from "@tauri-apps/api/app";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { confirm, open } from "@tauri-apps/plugin-dialog";
export { homeDir } from "@tauri-apps/api/path";

export interface Workspace {
  id: string;
  name: string;
  path: string;
  archived: boolean;
  /** Listed above the rest. */
  pinned?: boolean;
  /** Marked by hand to come back to it; choosing it clears the mark. */
  unread?: boolean;
  /** Ids from `LABELS`. */
  labels?: string[];
  /** The workspace this one is a worktree of, which it is listed under. */
  worktreeOf?: string;
  /** More folders shown beside `path`. */
  folders?: string[];
}

/** Another computer, reached over ssh. */
export interface Machine {
  id: string;
  name: string;
  /** A name from the ssh configuration, or `user@host`. */
  destination: string;
  /** `null` leaves it to the ssh configuration. */
  port: number | null;
}

/** How `ssh` gets to a machine. */
export type Target = Pick<Machine, "destination" | "port">;

/** Where a remote terminal runs; `resume` for a session left running there. */
export type Place = Target & { resume: boolean };

/** The connection of a remote terminal to its machine. */
export type PtyLink = { state: "connected" } | { state: "reconnecting" | "failed"; reason: string };

/** A host name of the ssh configuration, with `user@host` where ssh could say. */
export interface SshAlias {
  name: string;
  address: string | null;
}

export interface AppConfig {
  workspaces: Workspace[];
  ide: string | null;
  shell: string | null;
  /** As saved on disk; `parseAppearance` turns it into valid choices. */
  appearance?: unknown;
  /** As saved on disk; `parsePreferences` turns it into valid choices. */
  preferences?: unknown;
  machines?: Machine[];
}

export const sshAliases = (): Promise<SshAlias[]> => invoke("ssh_aliases");

export interface MachineProbe {
  /** `null` for a system there is no daemon for. */
  platform: string | null;
  daemon: "missing" | "outdated" | "ready";
}

/** Rejects with what ssh said when the machine cannot be reached without prompts. */
export const machineCheck = (destination: string, port: number | null): Promise<MachineProbe> => invoke("machine_check", { destination, port });

/** Puts this app's daemon on the machine, or replaces the one there. */
export const machineInstall = (destination: string, port: number | null): Promise<void> => invoke("machine_install", { destination, port });

export const machineUninstall = (destination: string, port: number | null): Promise<void> => invoke("machine_uninstall", { destination, port });

export const confirmUninstall = (name: string): Promise<boolean> =>
  confirm(`Uninstall Pulso from ${name}? Terminals running there will be ended.`, { title: "Uninstall daemon", kind: "warning" });

/** The macOS input source of the keyboard; `null` elsewhere or if unknown. */
export const keyboardLayout = (): Promise<string | null> => invoke("keyboard_layout");

export const configLoad = (): Promise<AppConfig> => invoke("config_load");

export const configSave = (config: AppConfig): Promise<void> => invoke("config_save", { config });

/** `null` before the first list; what it holds is checked by the caller. */
export const todoLoad = (): Promise<unknown> => invoke("todo_load");

export const todoSave = (list: Todo): Promise<void> => invoke("todo_save", { list });

export const setZoom = async (factor: number): Promise<void> => getCurrentWebview().setZoom(factor);

/** Asks for a folder; `null` when the dialog is cancelled. */
export const pickDirectory = (title = "Add workspace"): Promise<string | null> => open({ directory: true, title });

export const confirmArchive = (name: string): Promise<boolean> =>
  confirm(`Archive ${name}? Its running terminals will be closed.`, { title: "Archive workspace", kind: "warning" });

export const confirmClose = (name: string): Promise<boolean> =>
  confirm(`Close ${name}? Its running terminals will be closed. The folder stays on your computer.`, { title: "Close workspace", kind: "warning" });

export const confirmCloseUnsaved = (what: string): Promise<boolean> =>
  confirm(`Unsaved changes in ${what}. Close and lose them?`, { title: "Unsaved changes", kind: "warning" });

export interface Update {
  version: string;
  /** Whether the app can install it itself, or only send to the download. */
  installable: boolean;
}

/** The newer release, or `null` when this is the latest. */
export const updateCheck = (): Promise<Update | null> => invoke("update_check");

export const updateInstall = (): Promise<void> => invoke("update_install");

/** The version of the app that is running. */
export const appVersion = (): Promise<string> => getVersion();

export const updateOpenPage =(version: string): Promise<void> => invoke("update_open_page", { version });

export const openInFileManager = (path: string): Promise<void> => invoke("open_in_file_manager", { path });

export const openInIde = (path: string, ide: string): Promise<void> => invoke("open_in_ide", { path, ide });

export type AgentState = "working" | "idle" | "blocked";

/** An agent running in the foreground of one terminal. */
export interface Agent {
  sessionId: string;
  agent: string;
  state: AgentState;
}

export const onAgentsChanged = (handler: (agents: Agent[]) => void): Promise<UnlistenFn> =>
  listen<Agent[]>("agents-changed", (event) => handler(event.payload));

/** Watches these folders instead of the ones before; an empty list watches none. */
export const watchWorkspace = (paths: string[]): Promise<void> => invoke("watch_workspace", { paths });

/** Called with the watched folder in which something changed. */
export const onFsChanged = (handler: (root: string) => void): Promise<UnlistenFn> =>
  listen<string>("fs-changed", (event) => handler(event.payload));

export const hooksInstalled = (): Promise<boolean> => invoke("hooks_installed");

export const hooksInstall = (): Promise<void> => invoke("hooks_install");

export const hooksUninstall = (): Promise<void> => invoke("hooks_uninstall");

export interface FileNode {
  name: string;
  path: string;
  isDir: boolean;
}

export const fsReadDir = (path: string): Promise<FileNode[]> => invoke("fs_read_dir", { path });

export interface FileText {
  text: string;
  /** In bytes, as it is on disk. */
  size: number;
  /** When it was last changed on disk, in milliseconds since the epoch. */
  modified: number;
  /** Valid UTF-8, so that saving it changes nothing but what was typed. */
  editable: boolean;
}

export const fsReadFile = (path: string): Promise<FileText> => invoke("fs_read_file", { path });

/** Replaces the file and answers when it was changed; fails if it changed on disk since `expected`, the `modified` it was read with. */
export const fsWriteFile = (path: string, text: string, expected: number): Promise<number> => invoke("fs_write_file", { path, text, expected });

/** The bytes of a picture, as they are on disk. */
export const fsReadImage = (path: string): Promise<ArrayBuffer> => invoke("fs_read_image", { path });

/** The families installed on this computer; `mono` are those of fixed width. */
export interface SystemFonts {
  all: string[];
  mono: string[];
}

export const systemFonts = (): Promise<SystemFonts> => invoke("system_fonts");

/** Creates an empty file; fails if the name is taken. */
export const fsCreateFile = (parent: string, name: string): Promise<void> => invoke("fs_create_file", { parent, name });

/** `root` is the workspace folder, which the entry must be inside of. */
export const fsRename = (root: string, path: string, name: string): Promise<void> => invoke("fs_rename", { root, path, name });

/** Resolves to the path of the copy. */
export const fsDuplicate = (root: string, path: string): Promise<string> => invoke("fs_duplicate", { root, path });

/** Moves to the trash. */
export const fsDelete = (root: string, path: string): Promise<void> => invoke("fs_delete", { root, path });

export const confirmDelete = (name: string): Promise<boolean> => confirm(`Move ${name} to the Trash?`, { title: "Delete", kind: "warning" });

/** Files below `root` whose relative path contains `query`. */
export const fsSearchFiles = (root: string, query: string): Promise<string[]> => invoke("fs_search_files", { root, query });

/** Lines added and removed; `null` when they cannot be counted. */
export interface LineStat {
  added: number | null;
  removed: number | null;
}

export type ChangeKind = "modified" | "added" | "deleted" | "renamed" | "untracked" | "conflicted";

export interface ChangedFile {
  /** Relative to the repository root. */
  path: string;
  oldPath: string | null;
  kind: ChangeKind;
  staged: LineStat | null;
  unstaged: LineStat | null;
}

export interface GitStatus {
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  /** Where the folder is inside its repository, as `app/`; the paths of the files are written from the root. */
  prefix: string;
  /** A merge was started and is not committed yet; Rust always says. */
  merging?: boolean;
  files: ChangedFile[];
}

/** `null` when the folder is not inside a repository. */
export const gitStatus = (cwd: string): Promise<GitStatus | null> => invoke("git_status", { cwd });

export interface Commit {
  hash: string;
  subject: string;
  author: string;
  /** Seconds since the epoch. */
  date: number;
}

export interface CommitFile {
  path: string;
  oldPath: string | null;
  kind: ChangeKind;
  stat: LineStat;
}

/** The latest commits of the current branch, newest first. */
export const gitLog = (cwd: string, limit: number): Promise<Commit[]> => invoke("git_log", { cwd, limit });

export const gitCommitFiles = (cwd: string, hash: string): Promise<CommitFile[]> => invoke("git_commit_files", { cwd, hash });

/** The diff of one file of a commit; `oldPath` is given for a renamed one. */
export const gitCommitDiff = (cwd: string, hash: string, filePath: string, oldPath: string | null): Promise<string> =>
  invoke("git_commit_diff", { cwd, hash, filePath, oldPath });

/** The diff of one file from the last commit to the working tree, whatever is staged. */
export const gitDiffHead = (cwd: string, filePath: string): Promise<string> => invoke("git_diff_head", { cwd, filePath });

export const gitDiff = (cwd: string, filePath: string, staged: boolean): Promise<string> => invoke("git_diff", { cwd, filePath, staged });

/** Stages the working tree side of the files, by path from the repository root. */
export const gitStage = (cwd: string, paths: string[]): Promise<string> => invoke("git_stage", { cwd, paths });

/** Takes the files out of the index; their content on disk stays. */
export const gitUnstage = (cwd: string, paths: string[]): Promise<string> => invoke("git_unstage", { cwd, paths });

/** Throws away the unstaged changes: new files go to the Trash, edits to tracked files are lost. */
export const gitDiscard = (cwd: string, paths: string[]): Promise<string> => invoke("git_discard", { cwd, paths });

export const confirmDiscard = (what: string): Promise<boolean> =>
  confirm(`Discard the changes in ${what}? Edits to tracked files cannot be undone; new files go to the Trash.`, { title: "Discard changes", kind: "warning" });

export const confirmAbortMerge = (): Promise<boolean> =>
  confirm("Abort the merge? The branch goes back to how it was before it, and what you did during it is lost: solved conflicts and staged changes, new files included.", { title: "Abort merge", kind: "warning" });

export const gitAbortMerge = (cwd: string): Promise<string> => invoke("git_abort_merge", { cwd });

export interface Worktree {
  path: string;
  /** `null` on a detached head. */
  branch: string | null;
  /** The short hash of what is checked out. */
  commit: string;
  main: boolean;
  /** Git has it registered and its folder is gone. */
  missing: boolean;
  /** Why it is locked, empty when no reason was given. */
  locked: string | null;
  /** Pruning would forget it. */
  prunable: boolean;
}

/** What removing a linked worktree would take with it. */
export interface Leftovers {
  root: string;
  branch: string | null;
  /** Modified and untracked paths, which only a forced removal deletes. */
  changes: string[];
  ignored: string[];
  /** Why it cannot be removed at all. */
  refusal: string | null;
}

/** `null` when the folder is gone. */
export const gitWorktreeLinked = (cwd: string): Promise<boolean | null> => invoke("worktree_linked", { cwd });

/** `null` when the folder is gone or is not a linked worktree. */
export const gitWorktreeInspect = (cwd: string): Promise<Leftovers | null> => invoke("worktree_inspect", { cwd });

export const gitWorktreeContains = (root: string, paths: string[]): Promise<boolean[]> => invoke("worktree_contains", { root, paths });

export const gitWorktreeRemove = (cwd: string, force: boolean): Promise<void> => invoke("worktree_remove", { cwd, force });

export const gitWorktreePrune = (cwd: string): Promise<void> => invoke("worktree_prune", { cwd });

export const gitWorktreeList = (cwd: string): Promise<Worktree[]> => invoke("worktree_list", { cwd });

export interface CreatedWorktree {
  /** The folder to open. */
  path: string;
  /** What git complained about after making it, such as a failing hook. */
  warning: string | null;
}

/** Creates the branch in a folder of its own. */
export const gitWorktreeCreate = (cwd: string, branch: string, base: string): Promise<CreatedWorktree> => invoke("worktree_create", { cwd, branch, base });

export interface BranchList {
  current: string;
  local: string[];
  /** Named with their remote, as in `origin/main`. */
  remote: string[];
  /** The main branch by name, without its remote. */
  default: string | null;
  /** The other local branches switched to lately, the latest first. */
  recent: string[];
  /** When the last commit of each branch was made, in seconds since the epoch. */
  updated: Record<string, number>;
}

export const gitBranches = (cwd: string): Promise<BranchList> => invoke("git_branches", { cwd });

/** Only the branch checked out, which costs far less than listing them all. */
export const gitBranch = (cwd: string): Promise<string> => invoke("git_branch", { cwd });

/** Switches to a branch, or creates it from the current commit. Local changes are never discarded: they go along, or with `leave` they stay on the branch they were made on. */
export const gitCheckoutBranch = (cwd: string, branch: string, create: boolean, leave = false): Promise<void> =>
  invoke("git_checkout_branch", { cwd, branch, create, leave });

/** Deletes a local branch; `false` when it has unmerged commits, which only `force` gives up. */
export const gitDeleteBranch = (cwd: string, branch: string, force: boolean): Promise<boolean> =>
  invoke("git_delete_branch", { cwd, branch, force });

/** How many files were left on the current branch by a switch, `0` if none. */
export const gitStashed = (cwd: string): Promise<number> => invoke("git_stashed", { cwd });

/** Brings back the changes left on the current branch. */
export const gitRestoreStash = (cwd: string): Promise<void> => invoke("git_restore_stash", { cwd });

/** Git actions answer with what git printed. The user's hooks run and nothing is forced. */
/** The lines of a file chosen for a commit: the diff they were numbered from, and the changes left out. */
export interface PartialFile {
  path: string;
  diff: string;
  skipped: number[];
}

/**
 * Commits those files and no others; `message` is kept as written. A file in `partial` goes
 * in with only the changes not left out.
 */
export const gitCommit = (cwd: string, paths: string[], message: string, partial: PartialFile[] = []): Promise<string> =>
  invoke("git_commit", { cwd, paths, message, partial });

/** Reads what `origin` has now. Nothing in the working tree changes. */
export const gitFetch = (cwd: string): Promise<string> => invoke("git_fetch", { cwd });

/** When the repository last read its remote, in seconds since the epoch; `null` if it never has. */
export const gitLastFetched = (cwd: string): Promise<number | null> => invoke("git_last_fetched", { cwd });

export const gitPush = (cwd: string): Promise<string> => invoke("git_push", { cwd });

export const gitPull = (cwd: string): Promise<string> => invoke("git_pull", { cwd });

export const gitPullAndPush = (cwd: string): Promise<string> => invoke("git_pull_and_push", { cwd });

/** The services that host code, each reached through its own command line tool. */
export type Provider = "github" | "gitlab";

export type Connection = { state: "connected" } | { state: "notConnected"; reason: string } | { state: "notInstalled" };

export const integrationStatus = (provider: Provider): Promise<Connection> => invoke("integration_status", { provider });

export const openInstallPage = (provider: Provider): Promise<void> => invoke("open_install_page", { provider });

export const openLink = (url: string): Promise<void> => invoke("open_link", { url });

/** What the form of a new pull or merge request starts with. */
export interface PrPrefill {
  title: string;
  base: string | null;
  provider: Provider;
}

export const prPrefill = (cwd: string): Promise<PrPrefill> => invoke("pr_prefill", { cwd });

/** Resolves with what the tool says, the new request's address included. */
export const prCreate = (cwd: string, title: string, body: string, draft: boolean): Promise<string> =>
  invoke("pr_create", { cwd, title, body, draft });

export type RequestState = "open" | "merged" | "closed";

export type Checks = "passing" | "failing" | "pending";

/** A pull or merge request, the same whichever service holds it. */
export interface PullRequest {
  number: number;
  title: string;
  state: RequestState;
  draft: boolean;
  url: string;
  base: string;
  checks: Checks | null;
}

/** The request of the current branch; `request` is `null` while it has none. */
export interface PrView {
  provider: Provider;
  request: PullRequest | null;
}

export const prCurrent = (cwd: string): Promise<PrView> => invoke("pr_current", { cwd });

export type Review = "approved" | "changesRequested" | "required" | "pending";

/** Where one person or team stands on a request. */
export type Verdict = "approved" | "changesRequested" | "commented" | "pending";

export interface Reviews {
  outcome: Review | null;
  reviewers: Array<{ name: string; verdict: Verdict }>;
}

export const prReviews = (cwd: string, number: number): Promise<Reviews> => invoke("pr_reviews", { cwd, number });

/** One of the open requests of the repository. */
export interface ListedRequest {
  number: number;
  title: string;
  branch: string;
  draft: boolean;
  checks: Checks | null;
  conflicts: boolean;
  review: Review | null;
  author: string;
  /** ISO 8601, empty when the service does not say. */
  updatedAt: string;
  reviewers: string[];
}

export interface ListedIssue {
  number: number;
  title: string;
  author: string;
  assignees: string[];
  updatedAt: string;
}

/** The open issues of the repository; `more` when not all of them are here. */
export interface IssueList {
  provider: Provider;
  issues: ListedIssue[];
  more: boolean;
}

export const issueList = (cwd: string): Promise<IssueList> => invoke("issue_list", { cwd });

export const issueOpenPage = (cwd: string, number: number): Promise<void> => invoke("issue_open_page", { cwd, number });

/** The open requests of the repository; `more` when not all of them are here. */
export interface PrList {
  provider: Provider;
  requests: ListedRequest[];
  more: boolean;
}

export const prList = (cwd: string): Promise<PrList> => invoke("pr_list", { cwd });

/** Shows in the browser the request of that number, or else that of the current branch. */
export const prOpenPage = (cwd: string, number?: number): Promise<void> => invoke("pr_open_page", { cwd, number });

export const gitUpdateFromMain = (cwd: string): Promise<string> => invoke("git_update_from_main", { cwd });

export const gitMergeLocally = (cwd: string, sourceBranch: string): Promise<string> =>
  invoke("git_merge_locally", { cwd, sourceBranch });

export interface Folder {
  name: string;
  path: string;
  /** The path with the home directory written as `~`. */
  label: string;
}

/** Folders to open as projects: completions of a typed path, or those matching `query` near `roots`. */
export const projectFolders = (query: string, roots: string[]): Promise<Folder[]> => invoke("project_folders", { query, roots });

/** Creates a folder inside `parent` and returns its path. */
export const projectCreate = (parent: string, name: string): Promise<string> => invoke("project_create", { parent, name });

/** Clones into a folder of `parent` and returns its path. */
export const projectClone = (url: string, parent: string): Promise<string> => invoke("project_clone", { url, parent });

/** On a `machine` the shell starts in the home directory there, and `cwd` is not used. */
export const ptySpawn = (sessionId: string, cwd: string, cols: number, rows: number, machine: Place | null): Promise<void> =>
  invoke("pty_spawn", { sessionId, cwd, cols, rows, machine });

export const ptyWrite = (sessionId: string, data: string): Promise<void> => invoke("pty_write", { sessionId, data });

export const ptyResize = (sessionId: string, cols: number, rows: number): Promise<void> =>
  invoke("pty_resize", { sessionId, cols, rows });

/** Reports processed output; the backend pauses the session while too much is pending. */
export const ptyAck = (sessionId: string, bytes: number): Promise<void> => invoke("pty_ack", { sessionId, bytes });

export const ptyKill = (sessionId: string): Promise<void> => invoke("pty_kill", { sessionId });

/** Kills the session and resolves once nothing it started is left running. */
export const ptyEnd = (sessionId: string): Promise<void> => invoke("pty_end", { sessionId });

export const onPtyOutput = (sessionId: string, handler: (bytes: Uint8Array) => void): Promise<UnlistenFn> =>
  listen<number[]>(`pty-output:${sessionId}`, (event) => handler(new Uint8Array(event.payload)));

/** Old output of a remote session, to show in place of what is there. */
export const onPtyHistory = (sessionId: string, handler: (bytes: Uint8Array) => void): Promise<UnlistenFn> =>
  listen<number[]>(`pty-history:${sessionId}`, (event) => handler(new Uint8Array(event.payload)));

export const onPtyLink = (sessionId: string, handler: (link: PtyLink) => void): Promise<UnlistenFn> =>
  listen<PtyLink>(`pty-link:${sessionId}`, (event) => handler(event.payload));

/** Lets go of a remote session, which keeps running on its machine. */
export const ptyDetach = (sessionId: string): Promise<void> => invoke("pty_detach", { sessionId });

export const machineSessions = (destination: string, port: number | null): Promise<string[]> => invoke("machine_sessions", { destination, port });

/** Ends every session there and the daemon, which stays installed. */
export const machineStop = (destination: string, port: number | null): Promise<void> => invoke("machine_stop", { destination, port });

export const confirmStop = (name: string): Promise<boolean> =>
  confirm(`Stop ${name}? Every terminal running there will be ended.`, { title: "Stop machine", kind: "warning" });

export const confirmDisconnect = (name: string): Promise<boolean> =>
  confirm(`Remove ${name}? Its terminals will be disconnected and keep running there.`, { title: "Remove machine", kind: "warning" });

export const onPtyExit = (sessionId: string, handler: () => void): Promise<UnlistenFn> =>
  listen(`pty-exit:${sessionId}`, () => handler());
