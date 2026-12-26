import type { CSSProperties } from "react";
import { useShallow } from "zustand/react/shallow";
import { parseCommitKey, parseDiffKey } from "../../lib/changes";
import { place, type Rect } from "../../lib/panes";
import { usePaneShortcuts } from "../../lib/usePaneShortcuts";
import { paneOf, panesOf, shownIn } from "../../store/arrange";
import { activeRoot, type FileTab, useAppStore } from "../../store/useAppStore";
import { FileView } from "../FileViewer/FileView";
import { CommitDiffTab } from "../SidebarRight/Changes/CommitDiffTab";
import { DiffTab } from "../SidebarRight/Changes/DiffTab";
import { PaneDivider } from "./PaneDivider";
import { TabBar } from "./TabBar";
import { XtermView } from "./XtermView";
import { Watermark } from "./Watermark";

/** The height of a pane's tab bar, which its terminal starts below. */
const BAR = "2.25rem";
const WHOLE: Rect = { left: 0, top: 0, width: 1, height: 1 };

const percent = (share: number): string => `${share * 100}%`;

const at = ({ left, top, width, height }: Rect): CSSProperties => ({ left: percent(left), top: percent(top), width: percent(width), height: percent(height) });

const belowBar = ({ left, top, width, height }: Rect): CSSProperties => ({
  left: percent(left),
  top: `calc(${percent(top)} + ${BAR})`,
  width: percent(width),
  height: `calc(${percent(height)} - ${BAR})`,
});

/** Where each pane on screen goes: all of them, or the maximized one alone. */
function usePanes() {
  const panes = useAppStore(panesOf);
  const placed = place(panes.layout);
  const split = placed.panes.length > 1;
  if (!panes.maximized) return { ...placed, split };
  return { panes: [{ id: panes.focused, rect: WHOLE }], dividers: [], split };
}

/** A file, or the diff of one, in front of a pane. */
function Opened({ file, root }: { file: FileTab; root: string | null }) {
  const commit = parseCommitKey(file.path);
  if (commit) return root && <CommitDiffTab root={root} hash={commit.hash} path={commit.path} />;
  const diff = parseDiffKey(file.path);
  if (!diff) return <FileView file={file} />;
  return root && <DiffTab root={root} path={diff.path} filter={diff.filter} />;
}

/** The terminals and files of the current workspace, divided into panes. */
export function PaneArea() {
  usePaneShortcuts();
  // Only what is drawn: anything else in the store would redraw an open file.
  const state = useAppStore(
    useShallow(({ tabs, files, workspaces, panes, activeWorkspaceId, activeTabId, shownFile, repos }) => ({ tabs, files, workspaces, panes, activeWorkspaceId, activeTabId, shownFile, repos })),
  );
  const { panes, dividers, split } = usePanes();
  const { tabs, files, activeWorkspaceId } = state;
  const { focusPane, addTab } = useAppStore.getState();
  const here = (item: { workspaceId: string | null }): boolean => item.workspaceId === activeWorkspaceId;
  const rects = new Map(panes.map((pane) => [pane.id, pane.rect]));
  const folderOf = (id: string | null): string | null => state.workspaces.find((entry) => entry.id === id)?.path ?? null;
  const repoOf = (id: string): string | null => {
    const workspace = state.workspaces.find((entry) => entry.id === id);
    return workspace ? activeRoot(workspace, state.repos) : null;
  };
  const hasItems = tabs.some(here) || files.some(here);

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden">
      {hasItems &&
        panes.map(({ id, rect }, index) => {
          const file = files.find((entry) => here(entry) && entry.path === shownIn(state, id).file);
          return (
            <div key={id} role="group" aria-label={`Pane ${index + 1}`} className="absolute flex flex-col" style={at(rect)} onPointerDownCapture={(event) => event.button === 0 && focusPane(id)}>
              <TabBar pane={id} split={split} />
              {file && <Opened key={`${file.workspaceId}:${file.path}`} file={file} root={repoOf(file.workspaceId)} />}
            </div>
          );
        })}
      {/* Every session stays mounted, in one list whatever its pane: unmounting one would kill its shell. */}
      {tabs.map((tab) => {
        const pane = paneOf(tab);
        const rect = here(tab) ? rects.get(pane) : undefined;
        const shown = rect ? shownIn(state, pane) : null;
        const visible = shown !== null && shown.file === null && shown.tab === tab.id;
        return (
          <div key={tab.id} className={visible ? "absolute flex flex-col" : "hidden"} style={rect && belowBar(rect)} onPointerDownCapture={(event) => event.button === 0 && focusPane(pane)}>
            <XtermView tabId={tab.id} cwd={folderOf(tab.workspaceId)} visible={visible} active={visible && state.activeTabId === tab.id} />
          </div>
        );
      })}
      {dividers.map((divider) => (
        <PaneDivider key={divider.id} divider={divider} />
      ))}
      {!hasItems && (
        <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted">
          <Watermark />
          <p>No open terminals</p>
          <button type="button" className="rounded-md border border-border px-3 py-1.5 text-fg hover:bg-hover" onClick={addTab}>
            New terminal
          </button>
        </div>
      )}
    </div>
  );
}
