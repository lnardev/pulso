import { useAppStore } from "../../store/useAppStore";
import { PanelToggle } from "../PanelToggle";
import { FileSearch } from "./FileSearch";
import { FileTree } from "./FileTree";

export function SidebarRight() {
  const workspace = useAppStore((state) => state.workspaces.find((entry) => entry.id === state.activeWorkspaceId));

  return (
    <section aria-label="Inspector" className="flex h-full flex-col bg-surface">
      <div data-tauri-drag-region className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
        <div role="tablist" aria-label="Inspector views" className="flex gap-1 text-sm">
          <button type="button" role="tab" aria-selected className="rounded-md bg-hover px-2 py-0.5">
            Files
          </button>
          <button type="button" role="tab" aria-selected={false} disabled title="Not available yet" className="px-2 py-0.5 text-muted opacity-50">
            Changes
          </button>
        </div>
        <PanelToggle side="right" />
      </div>
      {workspace ? (
        <FileSearch key={workspace.id} root={workspace.path}>
          <FileTree root={workspace.path} />
        </FileSearch>
      ) : (
        <p className="px-3 py-4 text-center text-sm text-muted">Open a workspace to browse files</p>
      )}
    </section>
  );
}
