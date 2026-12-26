import { type InspectorView, useAppStore } from "../../store/useAppStore";
import { commitKey, diffKey } from "../../lib/changes";
import { HostingView } from "../Hosting/HostingView";
import { PanelToggle } from "../PanelToggle";
import { ChangesView } from "./Changes/ChangesView";
import { PullRequestView } from "./PullRequest/PullRequestView";
import { FileTree } from "./FileTree";
import { InspectorTabs } from "./InspectorTabs";
import { RepoPicker } from "./RepoPicker";
import { useInspectorData } from "./useInspectorData";

/** What opening a workspace would let each view do. */
const WITHOUT_WORKSPACE: Record<InspectorView, string> = {
  files: "browse files",
  changes: "see changes",
  pr: "see its pull request",
  tasks: "see its tasks",
};

export function SidebarRight() {
  const view = useAppStore((state) => state.inspectorView);
  const setView = useAppStore((state) => state.setInspectorView);
  const { workspace, root, folders, statuses, changed } = useInspectorData();

  // Files shows every folder, so only the views of one repository offer the choice.
  const picker = workspace && root && folders.length > 0 && (
    <RepoPicker folders={folders} chosen={root} statuses={statuses} onChoose={(folder) => useAppStore.getState().selectRepo(workspace.id, folder)}
      onRemove={(folder) => useAppStore.getState().removeFolder(workspace.id, folder)}
    />
  );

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
          <FileTree key={workspace.id} root={workspace.path} folders={workspace.folders ?? []} workspaceId={workspace.id} statuses={statuses} />
        </div>
      )}
      {workspace && root && view === "changes" && (
        <ChangesView key={`${workspace.id}:${root}`} root={root}
          onOpen={(path, filter) => useAppStore.getState().openFile(diffKey(path, filter))}
          onOpenCommit={(hash, path) => useAppStore.getState().openFile(commitKey(hash, path))}
          onOpenRequest={() => setView("pr")}
          picker={picker}
        />
      )}
      {workspace && root && view === "pr" && <PullRequestView key={`${workspace.id}:${root}`} root={root} picker={picker} />}
      {workspace && root && view === "tasks" && <HostingView key={`${workspace.id}:${root}`} root={root} picker={picker} />}
    </section>
  );
}
