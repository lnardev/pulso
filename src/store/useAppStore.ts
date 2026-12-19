import { type Appearance, DEFAULT_APPEARANCE, parseAppearance } from "../lib/appearance";
import { create } from "zustand";
import { DEFAULT_PREFERENCES, parsePreferences, type Preferences } from "../lib/preferences";
import type { Agent, AppConfig, Workspace } from "../lib/tauri";

export type PanelSide = "left" | "right";

const MAX_ALERTS = 3;

export interface AgentAlert {
  id: string;
  /** The terminal of the agent it is about. */
  tabId: string;
  text: string;
}

export interface TerminalTab {
  id: string;
  number: number;
  /** What the user called it; empty to show its number. Titles sent by programs are not used. */
  name: string;
  exited: boolean;
  /** `null` is the Home group, for terminals outside any workspace. */
  workspaceId: string | null;
  /** The PTY session shown by this tab, once it has one. */
  sessionId: string | null;
  /** When the terminal was opened, in milliseconds since the epoch. */
  openedAt: number;
}

export const tabLabel = (tab: TerminalTab): string => tab.name || `Terminal ${tab.number}`;

export interface FileTab {
  path: string;
  workspaceId: string;
  /** Whether a markdown file is shown as written rather than rendered. */
  source: boolean;
}

/** The file in front of the terminals in the current workspace, if any. */
export const shownFileTab = (state: Pick<AppState, "files" | "shownFile" | "activeWorkspaceId">): FileTab | undefined =>
  state.files.find((file) => file.path === state.shownFile && file.workspaceId === state.activeWorkspaceId);

interface AppState extends AppConfig {
  activeWorkspaceId: string | null;
  notice: string | null;
  applyConfig: (config: AppConfig) => void;
  setNotice: (notice: string) => void;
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
  setAddingProject: (open: boolean) => void;
  setIde: (ide: string | null) => void;
  setShell: (shell: string | null) => void;
  addWorkspace: (path: string) => void;
  selectWorkspace: (id: string | null) => void;
  /** Hides the workspace and closes its terminals. */
  archiveWorkspace: (id: string) => void;
  restoreWorkspace: (id: string) => void;
  /** An empty name leaves the one it has. */
  renameWorkspace: (id: string, name: string) => void;
  togglePinned: (id: string) => void;
  markUnread: (id: string) => void;
  toggleLabel: (id: string, label: string) => void;
  /** The projects ticked to act on together; `null` outside that mode. */
  selection: string[] | null;
  /** Ticks or unticks a project, starting the selection with it. */
  toggleSelected: (id: string) => void;
  endSelection: () => void;
  tabs: TerminalTab[];
  activeTabId: string | null;
  nextTabNumber: number;
  addTab: () => void;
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
  setFileSource: (path: string, source: boolean) => void;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  toggleLeftPanel: () => void;
  toggleRightPanel: () => void;
  setPanelCollapsed: (side: PanelSide, collapsed: boolean) => void;
}

const updateTab = (tabs: TerminalTab[], id: string, change: Partial<TerminalTab>): TerminalTab[] =>
  tabs.map((tab) => (tab.id === id ? { ...tab, ...change } : tab));

const folderName = (path: string): string => path.split("/").filter(Boolean).pop() ?? path;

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

const activate = (tabs: TerminalTab[], workspaceId: string | null) => ({
  activeWorkspaceId: workspaceId,
  activeTabId: inWorkspace(tabs, workspaceId).at(-1)?.id ?? null,
  shownFile: null,
});

const isFile =
  (path: string, workspaceId: string | null) =>
  (file: FileTab): boolean =>
    file.path === path && file.workspaceId === workspaceId;

const withoutFile = (state: AppState, path: string) => {
  const closing = state.files.find(isFile(path, state.activeWorkspaceId));
  if (!closing) return {};
  const files = state.files.filter((file) => file !== closing);
  if (state.shownFile !== path) return { files };
  const siblings = state.files.filter((file) => file.workspaceId === closing.workspaceId);
  const index = siblings.indexOf(closing);
  return { files, shownFile: (siblings[index - 1] ?? siblings[index + 1])?.path ?? null };
};

export const useAppStore = create<AppState>()((set) => ({
  workspaces: [],
  ide: null,
  shell: null,
  activeWorkspaceId: null,
  notice: null,
  appearance: DEFAULT_APPEARANCE,
  preferences: DEFAULT_PREFERENCES,
  usLayout: false,
  alerts: [],
  applyConfig: (config) => set({ ...config, appearance: parseAppearance(config.appearance), preferences: parsePreferences(config.preferences) }),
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
  setAddingProject: (addingProject) => set({ addingProject }),
  setIde: (ide) => set({ ide }),
  setShell: (shell) => set({ shell }),
  addWorkspace: (path) =>
    set((state) => {
      const known = state.workspaces.find((workspace) => workspace.path === path);
      if (known?.archived) return { workspaces: updateWorkspace(state.workspaces, known.id, { archived: false }), ...activate(state.tabs, known.id) };
      if (known) return activate(state.tabs, known.id);
      const workspace: Workspace = { id: crypto.randomUUID(), name: folderName(path), path, archived: false };
      return { workspaces: [...state.workspaces, workspace], ...activate(state.tabs, workspace.id) };
    }),
  selectWorkspace: (id) => set((state) => ({ workspaces: seen(state.workspaces, id), ...activate(state.tabs, id) })),
  archiveWorkspace: (id) =>
    set((state) => {
      const workspaces = updateWorkspace(state.workspaces, id, { archived: true });
      const tabs = state.tabs.filter((tab) => tab.workspaceId !== id);
      const files = state.files.filter((file) => file.workspaceId !== id);
      if (state.activeWorkspaceId !== id) return { workspaces, tabs, files };
      const next = workspaces.find((workspace) => !workspace.archived)?.id ?? null;
      return { workspaces, tabs, files, ...activate(tabs, next) };
    }),
  restoreWorkspace: (id) =>
    set((state) => ({ workspaces: updateWorkspace(state.workspaces, id, { archived: false }), ...activate(state.tabs, id) })),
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
  selection: null,
  toggleSelected: (id) => set((state) => ({ selection: toggled(state.selection ?? [], id) })),
  endSelection: () => set({ selection: null }),
  leftCollapsed: false,
  rightCollapsed: false,
  tabs: [],
  activeTabId: null,
  nextTabNumber: 1,
  addTab: () =>
    set((state) => {
      const tab: TerminalTab = {
        id: crypto.randomUUID(),
        number: state.nextTabNumber,
        name: "",
        exited: false,
        workspaceId: state.activeWorkspaceId,
        sessionId: null,
        openedAt: Date.now(),
      };
      return { tabs: [...state.tabs, tab], activeTabId: tab.id, shownFile: null, nextTabNumber: state.nextTabNumber + 1 };
    }),
  selectTab: (id) =>
    set((state) => {
      const workspaceId = state.tabs.find((tab) => tab.id === id)?.workspaceId ?? null;
      return { activeTabId: id, activeWorkspaceId: workspaceId, shownFile: null, workspaces: seen(state.workspaces, workspaceId) };
    }),
  closeTab: (id) =>
    set((state) => {
      const closing = state.tabs.find((tab) => tab.id === id);
      const tabs = state.tabs.filter((tab) => tab.id !== id);
      if (!closing || state.activeTabId !== id) return { tabs };
      const siblings = inWorkspace(state.tabs, closing.workspaceId);
      const index = siblings.indexOf(closing);
      const neighbour = siblings[index - 1] ?? siblings[index + 1];
      return { tabs, activeTabId: neighbour?.id ?? null };
    }),
  renameTab: (id, name) => set((state) => ({ tabs: updateTab(state.tabs, id, { name }) })),
  setSession: (id, sessionId) => set((state) => ({ tabs: updateTab(state.tabs, id, { sessionId }) })),
  agents: [],
  setAgents: (agents) => set({ agents }),
  markExited: (id) => set((state) => ({ tabs: updateTab(state.tabs, id, { exited: true }) })),
  files: [],
  shownFile: null,
  openFile: (path) =>
    set((state) => {
      const workspaceId = state.activeWorkspaceId;
      if (workspaceId === null) return {};
      if (state.files.some(isFile(path, workspaceId))) return { shownFile: path };
      return { shownFile: path, files: [...state.files, { path, workspaceId, source: false }] };
    }),
  closeFile: (path) => set((state) => withoutFile(state, path)),
  setFileSource: (path, source) =>
    set((state) => ({
      files: state.files.map((file) => (isFile(path, state.activeWorkspaceId)(file) ? { ...file, source } : file)),
    })),
  toggleLeftPanel: () => set((state) => ({ leftCollapsed: !state.leftCollapsed })),
  toggleRightPanel: () => set((state) => ({ rightCollapsed: !state.rightCollapsed })),
  setPanelCollapsed: (side, collapsed) =>
    set(side === "left" ? { leftCollapsed: collapsed } : { rightCollapsed: collapsed }),
}));
