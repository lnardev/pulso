import { type Appearance, DEFAULT_APPEARANCE, parseAppearance } from "../lib/appearance";
import { create } from "zustand";
import { DEFAULT_PREFERENCES, parsePreferences, type Preferences } from "../lib/preferences";
import { type Direction, paneIds, resizeSplit, splitPane } from "../lib/panes";
import type { Agent, AppConfig, Machine, PtyLink, Workspace } from "../lib/tauri";
import { arrange, type Panes, paneOf, panesOf, reveal, roomFor, withPanes } from "./arrange";
import { parseCommitKey, parseDiffKey } from "../lib/changes";
import { baseName, relativePath } from "../lib/paths";

export type PanelSide = "left" | "right";
export type InspectorView = "files" | "changes" | "pr" | "tasks";

const MAX_ALERTS = 3;

export interface AgentAlert {
  id: string;
  /** The terminal of the agent it is about. */
  tabId: string;
  text: string;
}

/** What is being done to a machine, or why it failed. */
export interface MachineTask {
  doing: string | null;
  failed: string | null;
}

export interface TerminalTab {
  id: string;
  number: number;
  /** Its place among the terminals of its workspace: the lowest free one when it was opened. */
  ordinal: number;
  /** What the user called it; empty to show its place, as Terminal 2. Titles sent by programs are not used. */
  name: string;
  exited: boolean;
  /** `null` is the Home group, for terminals outside any workspace. */
  workspaceId: string | null;
  /** The PTY session shown by this tab, once it has one. */
  sessionId: string | null;
  /** When the terminal was opened, in milliseconds since the epoch. */
  openedAt: number;
  /** The pane that holds it; unset is the first one. */
  paneId?: string;
  /** Its session was found running on its machine. */
  resumed?: boolean;
  /** A command to run once its shell has started. */
  startInput?: string;
}

/** What the user called it, else Terminal and its place among those of its workspace. */
export const tabLabel = (tab: TerminalTab): string => tab.name || `Terminal ${tab.ordinal}`;

/** The lowest place in the workspace that no open terminal holds. */
function freeOrdinal(tabs: readonly TerminalTab[], workspaceId: string | null): number {
  const taken = new Set(tabs.filter((tab) => tab.workspaceId === workspaceId).map((tab) => tab.ordinal));
  let ordinal = 1;
  while (taken.has(ordinal)) ordinal += 1;
  return ordinal;
}

/** The folder whose repository is shown: the chosen one while the workspace still has it, else its own. */
export const activeRoot = (workspace: Workspace, repos: Readonly<Record<string, string>>): string => {
  const chosen = repos[workspace.id];
  return chosen && workspace.folders?.includes(chosen) ? chosen : workspace.path;
};

export interface Draft {
  /** What was typed. */
  text: string;
  /** The text on disk it was typed over, as read when `modified` was. */
  saved: string;
  modified: number;
}

export interface FileTab {
  path: string;
  workspaceId: string;
  /** Whether a markdown file is shown as written rather than rendered. */
  source: boolean;
  /** Chosen by hand to colour it by; unset, it is detected. */
  language?: string;
  paneId?: string;
}

interface AppState extends AppConfig {
  machines: Machine[];
  addMachine: (name: string, destination: string, port: number | null) => void;
  /** Lets go of its terminals, which keep running there. */
  removeMachine: (id: string) => void;
  /** Takes its terminals off the screen without ending them. */
  disconnectMachine: (id: string) => void;
  /** Sessions whose tab went without being closed, so they are not to be ended. */
  released: ReadonlySet<string>;
  /** By machine: how often its tabs have been let go, so that an older answer about it is dropped. */
  releases: Readonly<Record<string, number>>;
  /** The machines being stopped, on which nothing is opened or recovered. */
  stopping: ReadonlySet<string>;
  setStopping: (machineId: string, stopping: boolean) => void;
  /** By tab: how the remote ones are connected. */
  links: Readonly<Record<string, PtyLink>>;
  setLink: (tabId: string, link: PtyLink) => void;
  /** The sessions this run has shown, so that none is taken up twice or after being closed. */
  seenSessions: ReadonlySet<string>;
  /** Gives a tab to each session kept on a machine, without moving the focus. */
  resumeSessions: (machineId: string, sessionIds: string[]) => void;
  /** By machine. Kept here so that closing Settings does not forget it. */
  machineTasks: Readonly<Record<string, MachineTask>>;
  setMachineTask: (id: string, task: MachineTask) => void;
  activeWorkspaceId: string | null;
  notice: string | null;
  /** Whether the file search was asked for and has yet to take the keyboard. */
  fileSearchWanted: boolean;
  /** Unfolds the right panel to search the files. */
  wantFileSearch: () => void;
  fileSearchFocused: () => void;
  applyConfig: (config: AppConfig) => void;
  /** `null` clears it. */
  setNotice: (notice: string | null) => void;
  preferences: Preferences;
  setPreferences: (change: Partial<Preferences>) => void;
  /** Whether the keyboard in use is a US one, on a Mac. */
  usLayout: boolean;
  setUsLayout: (usLayout: boolean) => void;
  alerts: AgentAlert[];
  pushAlert: (tabId: string, text: string) => void;
  dismissAlert: (id: string) => void;
  /** Whether the file tree lists names that start with a dot. */
  showHidden: boolean;
  /** Raised when the watched folder changes, so that what shows it is read again. */
  diskVersion: number;
  diskChanged: () => void;
  toggleHidden: () => void;
  appearance: Appearance;
  setAppearance: (change: Partial<Appearance>) => void;
  /** Whether the Add project window is open. */
  addingProject: boolean;
  /** The version whose update card was closed, until the app is opened again. */
  dismissedUpdate: string | null;
  dismissUpdate: (version: string) => void;
  setAddingProject: (open: boolean) => void;
  setIde: (ide: string | null) => void;
  setShell: (shell: string | null) => void;
  /** `worktreeOf` names the project of a new one that is a worktree. */
  addWorkspace: (path: string, worktreeOf?: string) => void;
  selectWorkspace: (id: string | null) => void;
  /** Hides the workspace and closes its terminals. */
  archiveWorkspace: (id: string) => void;
  /** Forgets the workspace and closes its terminals; its folder is not touched. */
  removeWorkspace: (id: string) => void;
  restoreWorkspace: (id: string) => void;
  /** An empty name leaves the one it has. */
  renameWorkspace: (id: string, name: string) => void;
  togglePinned: (id: string) => void;
  markUnread: (id: string) => void;
  toggleLabel: (id: string, label: string) => void;
  /** Shows another folder beside the workspace's own; one it already shows is ignored. */
  addFolder: (id: string, path: string) => void;
  /** Stops showing it. The folder itself, and the workspace's own one, are not touched. */
  removeFolder: (id: string, path: string) => void;
  /** By workspace: the folder whose repository was chosen. Not saved. */
  repos: Readonly<Record<string, string>>;
  /** Chooses it, and closes the diffs of the one before, whose paths belong to that repository. */
  selectRepo: (id: string, folder: string) => void;
  /** The projects ticked to act on together; `null` outside that mode. */
  selection: string[] | null;
  /** Ticks or unticks a project, starting the selection with it. */
  toggleSelected: (id: string) => void;
  endSelection: () => void;
  /** By project: how the centre area is divided. */
  panes: Readonly<Record<string, Panes>>;
  /** Opens a new terminal beside or below the focused pane. */
  splitPane: (direction: Direction) => void;
  focusPane: (pane: string) => void;
  /** Shows one pane alone, or all of them again. */
  toggleMaximized: (pane: string) => void;
  resizePane: (split: string, ratio: number) => void;
  tabs: TerminalTab[];
  activeTabId: string | null;
  nextTabNumber: number;
  addTab: () => void;
  /** Opens a terminal in the focused pane that runs the command. */
  addCommandTab: (command: string) => void;
  /** Hands over the command of the tab, so that it runs only once. */
  takeStartInput: (id: string) => string | undefined;
  selectTab: (id: string) => void;
  closeTab: (id: string) => void;
  renameTab: (id: string, name: string) => void;
  setSession: (id: string, sessionId: string) => void;
  agents: Agent[];
  setAgents: (agents: Agent[]) => void;
  markExited: (id: string) => void;
  files: FileTab[];
  /** The path of the file in front of the terminals; `null` shows the terminal. */
  shownFile: string | null;
  /** Opens a file of the current workspace in a tab, or brings its tab forward. */
  openFile: (path: string) => void;
  closeFile: (path: string) => void;
  /** What was typed in the editor of a file and is not on disk yet. */
  drafts: Record<string, Draft>;
  /** `null` drops the draft. */
  setDraft: (path: string, draft: Draft | null) => void;
  setFileSource: (path: string, source: boolean) => void;
  setFileLanguage: (path: string, language: string | undefined) => void;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  /** Kept here so that minimizing the right panel does not forget it. */
  inspectorView: InspectorView;
  setInspectorView: (view: InspectorView) => void;
  /** Unfolds the right panel on a view. */
  openInspector: (view: InspectorView) => void;
  toggleLeftPanel: () => void;
  toggleRightPanel: () => void;
  setPanelCollapsed: (side: PanelSide, collapsed: boolean) => void;
}

const updateTab = (tabs: TerminalTab[], id: string, change: Partial<TerminalTab>): TerminalTab[] =>
  tabs.map((tab) => (tab.id === id ? { ...tab, ...change } : tab));

const inWorkspace = (tabs: TerminalTab[], workspaceId: string | null): TerminalTab[] =>
  tabs.filter((tab) => tab.workspaceId === workspaceId);

const updateWorkspace = (workspaces: Workspace[], id: string, change: Partial<Workspace>): Workspace[] =>
  workspaces.map((workspace) => (workspace.id === id ? { ...workspace, ...change } : workspace));

/** Looking at a project clears its mark; the same list comes back when it had none. */
const seen = (workspaces: Workspace[], id: string | null): Workspace[] => {
  const marked = workspaces.find((workspace) => workspace.id === id && workspace.unread);
  return marked ? updateWorkspace(workspaces, marked.id, { unread: false }) : workspaces;
};

const toggled = (list: string[], item: string): string[] => (list.includes(item) ? list.filter((other) => other !== item) : [...list, item]);

/** The last terminal of the pane that had the focus there. */
const activate = (state: AppState, tabs: TerminalTab[], workspaceId: string | null) => {
  const { focused } = panesOf(state, workspaceId);
  const own = inWorkspace(tabs, workspaceId);
  const tab = own.filter((entry) => paneOf(entry) === focused).at(-1) ?? own.at(-1);
  return { activeWorkspaceId: workspaceId, activeTabId: tab?.id ?? null, shownFile: null };
};

/** Siblings share a project and a pane. */
const neighbourOf = <T extends { workspaceId: string | null; paneId?: string }>(list: T[], item: T): T | undefined => {
  const siblings = list.filter((other) => other.workspaceId === item.workspaceId && paneOf(other) === paneOf(item));
  const index = siblings.indexOf(item);
  return siblings[index - 1] ?? siblings[index + 1];
};

const newTab = (state: AppState, paneId: string): TerminalTab => ({
  id: crypto.randomUUID(),
  number: state.nextTabNumber,
  ordinal: freeOrdinal(state.tabs, state.activeWorkspaceId),
  name: "",
  exited: false,
  workspaceId: state.activeWorkspaceId,
  sessionId: null,
  openedAt: Date.now(),
  paneId,
});

const onStoppingMachine = (state: AppState): boolean => state.activeWorkspaceId !== null && state.stopping.has(state.activeWorkspaceId);

const addedTab = (state: AppState, paneId: string, startInput?: string) => {
  const tab = { ...newTab(state, paneId), startInput };
  return { tabs: [...state.tabs, tab], activeTabId: tab.id, shownFile: null, nextTabNumber: state.nextTabNumber + 1 };
};

/** A new terminal among the terminals. */
const openedTab = (state: AppState, startInput?: string) => {
  const { pane, panes } = roomFor(state, "terminal");
  return { ...addedTab(state, pane, startInput), ...(panes && { panes }) };
};

const openedFile = (state: AppState, path: string): Partial<AppState> => {
  const workspaceId = state.activeWorkspaceId;
  if (workspaceId === null) return {};
  const open = state.files.find(isFile(path, workspaceId));
  if (open) return { shownFile: path, ...reveal(state, paneOf(open)) };
  const { pane, panes } = roomFor(state, "file");
  return { shownFile: path, files: [...state.files, { path, workspaceId, source: false, paneId: pane }], ...(panes && { panes }) };
};

const resumedTabs = (state: AppState, machineId: string, sessionIds: string[]) => {
  if (!state.machines.some((machine) => machine.id === machineId)) return {};
  const fresh = sessionIds.filter((sessionId) => !state.seenSessions.has(sessionId));
  if (fresh.length === 0) return {};
  const paneId = panesOf(state, machineId).focused;
  const added = fresh.map((sessionId, index) => ({ ...newTab(state, paneId), workspaceId: machineId, number: state.nextTabNumber + index, sessionId, resumed: true }));
  return {
    tabs: [...state.tabs, ...added],
    nextTabNumber: state.nextTabNumber + added.length,
    seenSessions: new Set([...state.seenSessions, ...fresh]),
    released: new Set([...state.released].filter((sessionId) => !fresh.includes(sessionId))),
  };
};

/** Removes the machine's tabs, leaving their sessions to be taken up again. */
const withoutTabsOf = (state: AppState, machineId: string) => {
  const left = new Set(state.tabs.filter((tab) => tab.workspaceId === machineId).flatMap((tab) => tab.sessionId ?? []));
  return {
    tabs: state.tabs.filter((tab) => tab.workspaceId !== machineId),
    seenSessions: new Set([...state.seenSessions].filter((sessionId) => !left.has(sessionId))),
    released: new Set([...state.released, ...left]),
    releases: { ...state.releases, [machineId]: (state.releases[machineId] ?? 0) + 1 },
  };
};

const withoutMachine = (state: AppState, id: string) => {
  const machines = state.machines.filter((machine) => machine.id !== id);
  const gone = withoutTabsOf(state, id);
  if (state.activeWorkspaceId !== id) return { machines, ...gone };
  const next = state.workspaces.find((workspace) => !workspace.archived)?.id ?? null;
  return { machines, ...gone, ...activate(state, gone.tabs, next) };
};

/** Closes what the workspace had open, leaving it for another when it was in front. */
const withoutWorkspace = (state: AppState, id: string, workspaces: Workspace[]) => {
  const tabs = state.tabs.filter((tab) => tab.workspaceId !== id);
  const files = state.files.filter((file) => file.workspaceId !== id);
  const closing = new Set(state.files.filter((file) => file.workspaceId === id).map((file) => file.path));
  const drafts = Object.fromEntries(Object.entries(state.drafts).filter(([path]) => !closing.has(path)));
  if (state.activeWorkspaceId !== id) return { workspaces, tabs, files, drafts };
  const next = workspaces.find((workspace) => !workspace.archived)?.id ?? null;
  return { workspaces, tabs, files, drafts, ...activate(state, tabs, next) };
};

const isFile =
  (path: string, workspaceId: string | null) =>
  (file: FileTab): boolean =>
    file.path === path && file.workspaceId === workspaceId;

const withoutFile = (state: AppState, path: string) => {
  const closing = state.files.find(isFile(path, state.activeWorkspaceId));
  if (!closing) return {};
  const files = state.files.filter((file) => file !== closing);
  const { [path]: _dropped, ...drafts } = state.drafts;
  if (state.shownFile !== path) return { files, drafts };
  return { files, drafts, shownFile: neighbourOf(state.files, closing)?.path ?? null };
};

const withoutDiffs = (files: FileTab[], workspaceId: string): FileTab[] =>
  files.filter((file) => file.workspaceId !== workspaceId || (!parseDiffKey(file.path) && !parseCommitKey(file.path)));

export const useAppStore = create<AppState>()((set, get) => {
  /** For what changes the tabs or the focus: the panes are put in order after it. */
  const move = (change: (state: AppState) => Partial<AppState>): void => set((state) => arrange(state, change(state)));

  return {
  addCommandTab: (command) => move((state) => (onStoppingMachine(state) ? {} : openedTab(state, command))),
  takeStartInput: (id) => {
    const input = get().tabs.find((tab) => tab.id === id)?.startInput;
    if (input !== undefined) set((state) => ({ tabs: updateTab(state.tabs, id, { startInput: undefined }) }));
    return input;
  },
  workspaces: [],
  machines: [],
  addMachine: (name, destination, port) => set((state) => ({ machines: [...state.machines, { id: crypto.randomUUID(), name, destination, port }] })),
  removeMachine: (id) => move((state) => withoutMachine(state, id)),
  disconnectMachine: (id) => move((state) => withoutTabsOf(state, id)),
  released: new Set(),
  releases: {},
  stopping: new Set(),
  setStopping: (machineId, stopping) =>
    set((state) => {
      const next = new Set(state.stopping);
      if (stopping) next.add(machineId);
      else next.delete(machineId);
      return { stopping: next };
    }),
  links: {},
  setLink: (tabId, link) => set((state) => ({ links: { ...state.links, [tabId]: link } })),
  seenSessions: new Set(),
  resumeSessions: (machineId, sessionIds) => move((state) => resumedTabs(state, machineId, sessionIds)),
  machineTasks: {},
  setMachineTask: (id, task) => set((state) => ({ machineTasks: { ...state.machineTasks, [id]: task } })),
  ide: null,
  shell: null,
  activeWorkspaceId: null,
  notice: null,
  fileSearchWanted: false,
  wantFileSearch: () => set({ fileSearchWanted: true, rightCollapsed: false, inspectorView: "files" }),
  fileSearchFocused: () => set({ fileSearchWanted: false }),
  appearance: DEFAULT_APPEARANCE,
  preferences: DEFAULT_PREFERENCES,
  usLayout: false,
  alerts: [],
  applyConfig: (config) => set({ ...config, machines: config.machines ?? [], appearance: parseAppearance(config.appearance), preferences: parsePreferences(config.preferences) }),
  setPreferences: (change) => set((state) => ({ preferences: parsePreferences({ ...state.preferences, ...change }) })),
  setUsLayout: (usLayout) => set({ usLayout }),
  pushAlert: (tabId, text) => set((state) => ({ alerts: [...state.alerts, { id: crypto.randomUUID(), tabId, text }].slice(-MAX_ALERTS) })),
  dismissAlert: (id) => set((state) => ({ alerts: state.alerts.filter((alert) => alert.id !== id) })),
  setAppearance: (change) => set((state) => ({ appearance: parseAppearance({ ...state.appearance, ...change }) })),
  setNotice: (notice) => set({ notice }),
  showHidden: true,
  diskVersion: 0,
  diskChanged: () => set((state) => ({ diskVersion: state.diskVersion + 1 })),
  toggleHidden: () => set((state) => ({ showHidden: !state.showHidden })),
  addingProject: false,
  dismissedUpdate: null,
  dismissUpdate: (dismissedUpdate) => set({ dismissedUpdate }),
  setAddingProject: (addingProject) => set({ addingProject }),
  setIde: (ide) => set({ ide }),
  setShell: (shell) => set({ shell }),
  addWorkspace: (path, worktreeOf) =>
    move((state) => {
      const known = state.workspaces.find((workspace) => workspace.path === path);
      if (known?.archived) return { workspaces: updateWorkspace(state.workspaces, known.id, { archived: false }), ...activate(state, state.tabs, known.id) };
      if (known) return activate(state, state.tabs, known.id);
      const workspace: Workspace = { id: crypto.randomUUID(), name: baseName(path), path, archived: false, worktreeOf };
      return { workspaces: [...state.workspaces, workspace], ...activate(state, state.tabs, workspace.id) };
    }),
  selectWorkspace: (id) => move((state) => ({ workspaces: seen(state.workspaces, id), ...activate(state, state.tabs, id) })),
  archiveWorkspace: (id) => move((state) => withoutWorkspace(state, id, updateWorkspace(state.workspaces, id, { archived: true }))),
  removeWorkspace: (id) => move((state) => withoutWorkspace(state, id, state.workspaces.filter((workspace) => workspace.id !== id))),
  restoreWorkspace: (id) =>
    move((state) => ({ workspaces: updateWorkspace(state.workspaces, id, { archived: false }), ...activate(state, state.tabs, id) })),
  renameWorkspace: (id, name) =>
    set((state) => (name.trim() === "" ? {} : { workspaces: updateWorkspace(state.workspaces, id, { name: name.trim() }) })),
  togglePinned: (id) =>
    set((state) => ({
      workspaces: updateWorkspace(state.workspaces, id, { pinned: !state.workspaces.find((workspace) => workspace.id === id)?.pinned }),
    })),
  markUnread: (id) => set((state) => ({ workspaces: updateWorkspace(state.workspaces, id, { unread: true }) })),
  toggleLabel: (id, label) =>
    set((state) => ({
      workspaces: updateWorkspace(state.workspaces, id, { labels: toggled(state.workspaces.find((workspace) => workspace.id === id)?.labels ?? [], label) }),
    })),
  addFolder: (id, path) =>
    set((state) => {
      const workspace = state.workspaces.find((entry) => entry.id === id);
      const added = path.trim();
      const known = workspace && [workspace.path, ...(workspace.folders ?? [])].some((folder) => relativePath(folder, added) === "");
      return !workspace || !added || known ? {} : { workspaces: updateWorkspace(state.workspaces, id, { folders: [...(workspace.folders ?? []), added] }) };
    }),
  removeFolder: (id, path) =>
    move((state) => {
      const workspace = state.workspaces.find((entry) => entry.id === id);
      if (!workspace?.folders) return {};
      const workspaces = updateWorkspace(state.workspaces, id, { folders: workspace.folders.filter((folder) => folder !== path) });
      if (state.repos[id] !== path) return { workspaces };
      const { [id]: _left, ...repos } = state.repos;
      return { workspaces, repos, files: withoutDiffs(state.files, id) };
    }),
  repos: {},
  selectRepo: (id, folder) => move((state) => ({ repos: { ...state.repos, [id]: folder }, files: withoutDiffs(state.files, id) })),
  selection: null,
  toggleSelected: (id) => set((state) => ({ selection: toggled(state.selection ?? [], id) })),
  endSelection: () => set({ selection: null }),
  inspectorView: "files",
  setInspectorView: (inspectorView) => set({ inspectorView }),
  openInspector: (inspectorView) => set({ inspectorView, rightCollapsed: false }),
  leftCollapsed: false,
  rightCollapsed: false,
  tabs: [],
  activeTabId: null,
  nextTabNumber: 1,
  panes: {},
  addTab: () => move((state) => (onStoppingMachine(state) ? {} : openedTab(state))),
  splitPane: (direction) =>
    move((state) => {
      if (onStoppingMachine(state)) return {};
      const { layout, focused } = panesOf(state);
      const added = crypto.randomUUID();
      const panes = withPanes(state, { layout: splitPane(layout, focused, added, direction), focused: added, maximized: false });
      return { ...addedTab(state, added), panes };
    }),
  focusPane: (pane) =>
    set((state) => (panesOf(state).focused === pane ? {} : arrange(state, { activeTabId: null, shownFile: null, panes: withPanes(state, { focused: pane }) }))),
  toggleMaximized: (pane) => {
    useAppStore.getState().focusPane(pane);
    set((state) => {
      const { layout, maximized } = panesOf(state);
      return { panes: withPanes(state, { maximized: !maximized && paneIds(layout).length > 1 }) };
    });
  },
  resizePane: (split, ratio) => set((state) => ({ panes: withPanes(state, { layout: resizeSplit(panesOf(state).layout, split, ratio) }) })),
  selectTab: (id) =>
    move((state) => {
      const workspaceId = state.tabs.find((tab) => tab.id === id)?.workspaceId ?? null;
      return { activeTabId: id, activeWorkspaceId: workspaceId, shownFile: null, workspaces: seen(state.workspaces, workspaceId) };
    }),
  closeTab: (id) =>
    move((state) => {
      const closing = state.tabs.find((tab) => tab.id === id);
      const tabs = state.tabs.filter((tab) => tab.id !== id);
      if (!closing) return { tabs };
      const next = neighbourOf(state.tabs, closing)?.id ?? null;
      if (state.activeTabId === id) return { tabs, activeTabId: next };
      // Its pane, without the focus, keeps what it had unless that is what closes.
      const { front } = panesOf(state, closing.workspaceId);
      const pane = paneOf(closing);
      if (front[pane]?.tab !== id) return { tabs };
      return { tabs, panes: withPanes(state, { front: { ...front, [pane]: { tab: next, file: front[pane].file } } }) };
    }),
  renameTab: (id, name) => set((state) => ({ tabs: updateTab(state.tabs, id, { name }) })),
  setSession: (id, sessionId) =>
    set((state) => ({ tabs: updateTab(state.tabs, id, { sessionId }), seenSessions: new Set([...state.seenSessions, sessionId]) })),
  agents: [],
  setAgents: (agents) => set({ agents }),
  markExited: (id) => set((state) => ({ tabs: updateTab(state.tabs, id, { exited: true }) })),
  files: [],
  shownFile: null,
  openFile: (path) => move((state) => openedFile(state, path)),
  closeFile: (path) => move((state) => withoutFile(state, path)),
  drafts: {},
  setDraft: (path, draft) =>
    set((state) => {
      const { [path]: _dropped, ...others } = state.drafts;
      return { drafts: draft ? { ...others, [path]: draft } : others };
    }),
  setFileSource: (path, source) =>
    set((state) => ({
      files: state.files.map((file) => (isFile(path, state.activeWorkspaceId)(file) ? { ...file, source } : file)),
    })),
  setFileLanguage: (path, language) =>
    set((state) => ({
      files: state.files.map((file) => (isFile(path, state.activeWorkspaceId)(file) ? { ...file, language } : file)),
    })),
  toggleLeftPanel: () => set((state) => ({ leftCollapsed: !state.leftCollapsed })),
  toggleRightPanel: () => set((state) => ({ rightCollapsed: !state.rightCollapsed })),
  setPanelCollapsed: (side, collapsed) =>
    set(side === "left" ? { leftCollapsed: collapsed } : { rightCollapsed: collapsed }),
};
});
