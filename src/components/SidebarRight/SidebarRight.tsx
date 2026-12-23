import { useState } from "react";
import { useAppStore } from "../../store/useAppStore";
import { useGitStore } from "../../store/useGitStore";
import { commitKey, diffKey } from "../../lib/changes";
import { HostingView } from "../Hosting/HostingView";
import { PanelToggle } from "../PanelToggle";
import { ChangesView } from "./Changes/ChangesView";
import { PullRequestView } from "./PullRequest/PullRequestView";
import { FileTree } from "./FileTree";
import { type InspectorView, InspectorTabs } from "./InspectorTabs";

/** What opening a workspace would let each view do. */
const WITHOUT_WORKSPACE: Record<InspectorView, string> = {
  files: "browse files",
  changes: "see changes",
  pr: "see its pull request",
  tasks: "see its tasks",
};

export function SidebarRight() {
  const workspace = useAppStore((state) => state.workspaces.find((entry) => entry.id === state.activeWorkspaceId));
  const [view, setView] = useState<InspectorView>("files");
  // Read by the Git button of the header, which is always there.
  const changed = useGitStore((state) => (state.cwd === workspace?.path ? (state.status?.files.length ?? 0) : 0));

  return (
    <section aria-label="Inspector" className="flex h-full flex-col bg-bg">
      <div data-tauri-drag-region className="@container flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border px-2">
        <InspectorTabs active={view} changed={changed} onSelect={setView} />
        <PanelToggle side="right" />
      </div>
      {!workspace && (
        <p className="px-3 py-4 text-center text-sm text-muted">Open a workspace to {WITHOUT_WORKSPACE[view]}</p>
      )}
      {workspace && (
        // Hidden rather than unmounted, so the file tree keeps its open folders.
        <div hidden={view !== "files"} className="flex min-h-0 flex-1 flex-col">
          <FileTree key={workspace.id} root={workspace.path} folders={workspace.folders ?? []} workspaceId={workspace.id} />
        </div>
      )}
      {workspace && view === "changes" && (
        <ChangesView key={workspace.id} root={workspace.path} 
          onOpen={(path, filter) => useAppStore.getState().openFile(diffKey(path, filter))}
          onOpenCommit={(hash, path) => useAppStore.getState().openFile(commitKey(hash, path))}
          onOpenRequest={() => setView("pr")}
        />
      )}
      {workspace && view === "pr" && <PullRequestView key={workspace.id} root={workspace.path} />}
      {workspace && view === "tasks" && <HostingView key={workspace.id} root={workspace.path} />}
    </section>
  );
}
