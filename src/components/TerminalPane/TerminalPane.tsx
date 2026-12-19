import { isMacOs } from "../../lib/platform";
import { shownFileTab, tabLabel, useAppStore } from "../../store/useAppStore";
import { FileView } from "../FileViewer/FileView";
import { PanelToggle } from "../PanelToggle";
import { GitButton } from "./GitButton";
import { IdeButton } from "./IdeButton";
import { TabBar } from "./TabBar";
import { XtermView } from "./XtermView";

export function TerminalPane() {
  const leftCollapsed = useAppStore((state) => state.leftCollapsed);
  const rightCollapsed = useAppStore((state) => state.rightCollapsed);

  const tabs = useAppStore((state) => state.tabs);
  const activeTabId = useAppStore((state) => state.activeTabId);
  const addTab = useAppStore((state) => state.addTab);
  const workspaces = useAppStore((state) => state.workspaces);
  const activeWorkspaceId = useAppStore((state) => state.activeWorkspaceId);
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const workspace = workspaces.find((entry) => entry.id === activeWorkspaceId);
  const hasTabs = tabs.some((tab) => tab.workspaceId === activeWorkspaceId);
  const file = useAppStore(shownFileTab);
  const hasFiles = useAppStore((state) => state.files.some((entry) => entry.workspaceId === state.activeWorkspaceId));
  const folderOf = (id: string | null): string | null => workspaces.find((entry) => entry.id === id)?.path ?? null;

  return (
    <section aria-label="Terminal" className="flex h-full flex-col bg-bg">
      <header
        data-tauri-drag-region
        className={`flex h-9 shrink-0 items-center gap-2 border-b border-border px-3 ${leftCollapsed && isMacOs ? "pl-20" : ""}`}
      >
        {leftCollapsed && <PanelToggle side="left" />}
        <h1 className="truncate text-sm">{activeTab ? tabLabel(activeTab) : "Pulso"}</h1>
        {workspace && <span className="truncate text-sm text-muted">{workspace.name}</span>}
        <div className="ml-auto flex min-w-0 items-center gap-2">
          {workspace && <GitButton key={workspace.id} workspace={workspace} />}
          {workspace && <IdeButton key={workspace.id} folder={workspace.path} />}
          {rightCollapsed && <PanelToggle side="right" />}
        </div>
      </header>
      {(hasTabs || hasFiles) && <TabBar />}
      {/* Every session stays mounted: unmounting one would kill its shell. */}
      {tabs.map((tab) => (
        <XtermView key={tab.id} tabId={tab.id} cwd={folderOf(tab.workspaceId)} active={!file && tab.id === activeTabId} />
      ))}
      {file && <FileView key={`${file.workspaceId}:${file.path}`} file={file} />}
      {!hasTabs && !file && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-muted">
          <p>No open terminals</p>
          <button type="button" className="rounded-md border border-border px-3 py-1.5 text-fg hover:bg-hover" onClick={addTab}>
            New terminal
          </button>
        </div>
      )}
    </section>
  );
}
