import { useState } from "react";
import { useAppStore } from "../../store/useAppStore";
import { PanelToggle } from "../PanelToggle";
import { ChangesView } from "./Changes/ChangesView";
import { FileSearch } from "./FileSearch";
import { FileTree } from "./FileTree";

const VIEWS = { files: "Files", changes: "Changes" } as const;

type View = keyof typeof VIEWS;

export function SidebarRight() {
  const workspace = useAppStore((state) => state.workspaces.find((entry) => entry.id === state.activeWorkspaceId));
  const [view, setView] = useState<View>("files");

  return (
    <section aria-label="Inspector" className="flex h-full flex-col bg-surface">
      <div data-tauri-drag-region className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
        <div role="tablist" aria-label="Inspector views" className="flex gap-1 text-sm">
          {(Object.keys(VIEWS) as View[]).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={view === key}
              className={`rounded-md px-2 py-0.5 ${view === key ? "bg-hover" : "text-muted hover:text-fg"}`}
              onClick={() => setView(key)}
            >
              {VIEWS[key]}
            </button>
          ))}
        </div>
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
      {workspace && view === "changes" && <ChangesView key={workspace.id} root={workspace.path} />}
    </section>
  );
}
