import { useState } from "react";
import { useAppStore } from "../../store/useAppStore";
import { PanelToggle } from "../PanelToggle";
import { ChangesView } from "./Changes/ChangesView";
import { DiffTab, type OpenedDiff } from "./Changes/DiffTab";
import { FileSearch } from "./FileSearch";
import { FileTree } from "./FileTree";
import { type InspectorView, InspectorTabs } from "./InspectorTabs";

export function SidebarRight() {
  const workspace = useAppStore((state) => state.workspaces.find((entry) => entry.id === state.activeWorkspaceId));
  const [view, setView] = useState<InspectorView>("files");
  const [opened, setOpened] = useState<OpenedDiff | null>(null);

  return (
    <section aria-label="Inspector" className="flex h-full flex-col bg-surface">
      <div data-tauri-drag-region className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border px-2">
        <InspectorTabs active={view} onSelect={setView} />
        <PanelToggle side="right" />
      </div>
      {!workspace && (
        <p className="px-3 py-4 text-center text-sm text-muted">Open a workspace to {view === "files" ? "browse files" : "see changes"}</p>
      )}
      {workspace && (
        // Hidden rather than unmounted, so the file tree keeps its open folders.
        <div hidden={view !== "files"} className="flex min-h-0 flex-1 flex-col">
          <FileSearch key={workspace.id} root={workspace.path}>
            <FileTree root={workspace.path} />
          </FileSearch>
        </div>
      )}
      {workspace && view !== "files" && (
        // Stays mounted behind Diff: it keeps its filter and folders, and reads the repository.
        <div hidden={view !== "changes"} className="flex min-h-0 flex-1 flex-col">
          <ChangesView
            key={workspace.id}
            root={workspace.path}
            onOpen={(path, filter) => {
              setOpened({ root: workspace.path, path, filter });
              setView("diff");
            }}
          />
        </div>
      )}
      {workspace && view === "diff" && <DiffTab root={workspace.path} opened={opened} onBack={() => setView("changes")} />}
    </section>
  );
}
