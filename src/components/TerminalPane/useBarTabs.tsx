import { SquareTerminal } from "lucide-react";
import type { ReactNode } from "react";
import { fileIcon } from "../../lib/fileIcons";
import { type FileTab, type TerminalTab, tabLabel, useAppStore } from "../../store/useAppStore";

/** One tab of the bar, whatever it shows. */
export interface BarTab {
  key: string;
  label: string;
  title: string;
  selected: boolean;
  icon: ReactNode;
  /** Shown after the name. */
  mark?: ReactNode;
  select: () => void;
  close: () => void;
  /** What identifies it elsewhere; `value` is `null` until there is one. */
  copy: { label: string; value: string | null; hint?: string };
  /** Only what has a name of its own can be renamed. */
  rename?: (name: string) => void;
}

type State = ReturnType<typeof useAppStore.getState>;

function terminalTab(tab: TerminalTab, state: State): BarTab {
  const { id, sessionId } = tab;
  return {
    key: id,
    label: tabLabel(tab),
    title: tabLabel(tab),
    selected: state.shownFile === null && state.activeTabId === id,
    icon: <SquareTerminal size={14} className="shrink-0" aria-hidden />,
    mark: tab.exited && <span role="img" aria-label="Process exited" className="size-1.5 shrink-0 rounded-full bg-muted" />,
    select: () => state.selectTab(id),
    close: () => state.closeTab(id),
    copy: { label: "Copy terminal id", value: sessionId, hint: sessionId?.slice(0, 7) },
    rename: (name) => state.renameTab(id, name),
  };
}

function fileTab({ path }: FileTab, state: State): BarTab {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const { Icon, color } = fileIcon(name);
  return {
    key: path,
    label: name,
    title: path,
    selected: state.shownFile === path,
    icon: <Icon size={14} className={`shrink-0 ${color}`} aria-hidden />,
    select: () => state.openFile(path),
    close: () => state.closeFile(path),
    copy: { label: "Copy path", value: path },
  };
}

/** The terminals of the current workspace, then its open files. */
export function useBarTabs(): BarTab[] {
  const state = useAppStore();
  const here = ({ workspaceId }: { workspaceId: string | null }): boolean => workspaceId === state.activeWorkspaceId;

  return [...state.tabs.filter(here).map((tab) => terminalTab(tab, state)), ...state.files.filter(here).map((file) => fileTab(file, state))];
}
