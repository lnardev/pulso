import { FileDiff, Terminal } from "lucide-react";
import type { ReactNode } from "react";
import { confirmAndCloseFile } from "../../lib/confirmAndCloseFile";
import { parseCommitKey, parseDiffKey } from "../../lib/changes";
import { fileIcon } from "../../lib/fileIcons";
import { paneOf, shownIn } from "../../store/arrange";
import { type FileTab, type TerminalTab, tabLabel, useAppStore } from "../../store/useAppStore";
import { baseName } from "../../lib/paths";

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
  const shown = shownIn(state, paneOf(tab));
  const { id, sessionId } = tab;
  return {
    key: id,
    label: tabLabel(tab, state.workspaces),
    title: tabLabel(tab, state.workspaces),
    selected: shown.file === null && shown.tab === id,
    icon: <Terminal size={14} className="shrink-0" aria-hidden />,
    mark: tab.exited && <span role="img" aria-label="Process exited" className="size-1.5 shrink-0 rounded-full bg-muted" />,
    select: () => state.selectTab(id),
    close: () => state.closeTab(id),
    copy: { label: "Copy terminal id", value: sessionId, hint: sessionId?.slice(0, 7) },
    rename: (name) => state.renameTab(id, name),
  };
}

function fileTab(file: FileTab, state: State): BarTab {
  const { path } = file;
  const diff = parseDiffKey(path);
  const commit = parseCommitKey(path);
  const name = baseName(diff?.path ?? commit?.path ?? path);
  const { Icon, color } = diff || commit ? { Icon: FileDiff, color: "text-accent" } : fileIcon(name);
  const sides = diff && diff.filter !== "all" ? ` (${diff.filter})` : "";
  return {
    key: path,
    label: name,
    title: commit ? `${commit.path} (${commit.hash.slice(0, 7)})` : `${diff?.path ?? path}${sides}`,
    selected: shownIn(state, paneOf(file)).file === path,
    icon: <Icon size={14} className={`shrink-0 ${color}`} aria-hidden />,
    select: () => state.openFile(path),
    mark: state.unsaved.includes(path) && <span role="img" aria-label="Unsaved changes" className="size-1.5 shrink-0 rounded-full bg-accent" />,
    close: () => void confirmAndCloseFile(path),
    copy: { label: diff || commit ? "Copy file path" : "Copy path", value: diff?.path ?? commit?.path ?? path },
  };
}

/** The terminals of a pane of the current workspace, then its open files. */
export function useBarTabs(pane: string): BarTab[] {
  const state = useAppStore();
  const here = (item: { workspaceId: string | null; paneId?: string }): boolean => item.workspaceId === state.activeWorkspaceId && paneOf(item) === pane;

  return [...state.tabs.filter(here).map((tab) => terminalTab(tab, state)), ...state.files.filter(here).map((file) => fileTab(file, state))];
}
