/**
 * Keeps the panes of each project in step with its tabs. `activeTabId` and
 * `shownFile` are what the focused pane shows; the others remember their own.
 */
import { type Layout, paneIds, removePane } from "../lib/panes";

export const FIRST_PANE = "main";

/** What a pane has in front: its terminal, and the file over it if any. */
export interface Front {
  tab: string | null;
  file: string | null;
}

export interface Panes {
  layout: Layout;
  focused: string;
  maximized: boolean;
  front: Readonly<Record<string, Front>>;
}

interface Placed {
  workspaceId: string | null;
  /** Unset on what was opened before there was a second pane. */
  paneId?: string;
}

export interface Arranged {
  activeWorkspaceId: string | null;
  activeTabId: string | null;
  shownFile: string | null;
  tabs: readonly (Placed & { id: string })[];
  files: readonly (Placed & { path: string })[];
  panes: Readonly<Record<string, Panes>>;
}

const ONE_PANE: Panes = { layout: { pane: FIRST_PANE }, focused: FIRST_PANE, maximized: false, front: {} };

export const paneOf = ({ paneId }: Placed): string => paneId ?? FIRST_PANE;

const keyOf = (workspaceId: string | null): string => workspaceId ?? "home";

export const panesOf = (state: Pick<Arranged, "panes" | "activeWorkspaceId">, workspaceId = state.activeWorkspaceId): Panes =>
  state.panes[keyOf(workspaceId)] ?? ONE_PANE;

export function shownIn(state: Arranged, pane: string): Front {
  const panes = panesOf(state);
  if (panes.focused === pane) return { tab: state.activeTabId, file: state.shownFile };
  return panes.front[pane] ?? { tab: null, file: null };
}

export const withPanes = (state: Arranged, change: Partial<Panes>): Record<string, Panes> => ({
  ...state.panes,
  [keyOf(state.activeWorkspaceId)]: { ...panesOf(state), ...change },
});

/** Drops the panes left empty, and leaves every other one showing something of its own. */
function settle(state: Arranged): Partial<Arranged> {
  const here = <T extends Placed>(list: readonly T[]): T[] => list.filter((item) => item.workspaceId === state.activeWorkspaceId);
  const tabs = here(state.tabs);
  const files = here(state.files);
  const current = panesOf(state);

  let layout = current.layout;
  const used = new Set([...tabs, ...files].map(paneOf));
  for (const pane of paneIds(layout)) {
    if (!used.has(pane) && paneIds(layout).length > 1) layout = removePane(layout, pane) ?? layout;
  }
  const ids = paneIds(layout);

  // The focus follows whatever was asked for, wherever it is.
  const shown = files.find((file) => file.path === state.shownFile);
  const active = tabs.find((tab) => tab.id === state.activeTabId);
  const target = shown ?? active;
  const before = paneIds(current.layout);
  const neighbour = before.slice(0, before.indexOf(current.focused)).reverse().find((id) => ids.includes(id));
  const focused = target ? paneOf(target) : ids.includes(current.focused) ? current.focused : (neighbour ?? ids[0]);

  const front: Record<string, Front> = {};
  for (const pane of ids) {
    const own = tabs.filter((tab) => paneOf(tab) === pane);
    const open = files.filter((file) => paneOf(file) === pane);
    const kept = current.front[pane];
    const tab = own.find((entry) => entry.id === kept?.tab)?.id ?? own.at(-1)?.id ?? null;
    const file = open.find((entry) => entry.path === kept?.file)?.path ?? (tab === null ? (open[0]?.path ?? null) : null);
    front[pane] = { tab, file };
  }
  if (target) {
    front[focused] = { tab: active && paneOf(active) === focused ? active.id : front[focused].tab, file: shown?.path ?? null };
  }

  return {
    activeTabId: front[focused].tab,
    shownFile: front[focused].file,
    panes: withPanes(state, { layout, focused, front, maximized: current.maximized && ids.length > 1 }),
  };
}

/** Whether a terminal can be seen: in front of its pane, and that pane on screen. */
export function isOnScreen(state: Arranged, tabId: string): boolean {
  const tab = state.tabs.find((entry) => entry.id === tabId);
  if (!tab || tab.workspaceId !== state.activeWorkspaceId) return false;
  const pane = paneOf(tab);
  const { focused, maximized } = panesOf(state);
  const front = shownIn(state, pane);
  return front.tab === tabId && front.file === null && (!maximized || focused === pane);
}

/** Applies `change` and then puts the panes of the project in front in order. */
export function arrange<S extends Arranged>(state: S, change: Partial<S>): Partial<S> {
  return { ...change, ...settle({ ...state, ...change }) } as Partial<S>;
}
