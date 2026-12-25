import { useMemo, useState } from "react";
import { activeRoot, useAppStore } from "../../store/useAppStore";
import { useGitStore } from "../../store/useGitStore";
import { commitKey, diffKey } from "../../lib/changes";
import { HostingView } from "../Hosting/HostingView";
import { PanelToggle } from "../PanelToggle";
import { ChangesView } from "./Changes/ChangesView";
import { PullRequestView } from "./PullRequest/PullRequestView";
import { FileTree } from "./FileTree";
import { type InspectorView, InspectorTabs } from "./InspectorTabs";
import { RepoPicker, useRepoStatuses } from "./RepoPicker";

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
  // While rendering, so the search is on screen by the time it takes the keyboard.
  if (useAppStore((state) => state.fileSearchWanted) && view !== "files") setView("files");
  const root = useAppStore((state) => (workspace ? activeRoot(workspace, state.repos) : null));
  // None to choose between with a single folder, and nothing extra to read.
  const folders = useMemo(() => (workspace?.folders?.length ? [workspace.path, ...workspace.folders] : []), [workspace]);
  const statuses = useRepoStatuses(folders, root);
  // Read by the Git button of the header, which is always there.
  const own = useGitStore((state) => (state.cwd === root ? (state.status?.files.length ?? 0) : 0));
  const changed = folders.length > 0 ? folders.reduce((sum, folder) => sum + (statuses[folder]?.files.length ?? 0), 0) : own;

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
