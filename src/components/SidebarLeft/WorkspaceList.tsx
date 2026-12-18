import { Plus } from "lucide-react";
import { useNow } from "../../lib/useNow";
import { useAppStore } from "../../store/useAppStore";
import { WorkspaceGroup } from "./WorkspaceGroup";

export function WorkspaceList() {
  const workspaces = useAppStore((state) => state.workspaces);
  const tabs = useAppStore((state) => state.tabs);
  const notice = useAppStore((state) => state.notice);
  const visible = workspaces.filter((workspace) => !workspace.archived);
  const showHome = visible.length === 0 || tabs.some((tab) => tab.workspaceId === null);
  // One clock for every terminal's age.
  const now = useNow(30_000);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2">
      <div className="flex items-center justify-between py-1 pl-1">
        <h2 className="text-xs text-muted">Workspaces</h2>
        <button type="button" className="icon-button" aria-label="Add workspace" title="Add workspace" onClick={() => useAppStore.getState().setAddingProject(true)}>
          <Plus size={14} aria-hidden />
        </button>
      </div>
      {notice && (
        <p role="alert" className="select-text px-1 pb-2 text-xs text-red-400">
          {notice}
        </p>
      )}
      {visible.map((workspace) => (
        <WorkspaceGroup key={workspace.id} id={workspace.id} name={workspace.name} path={workspace.path} now={now} />
      ))}
      {showHome && <WorkspaceGroup id={null} name="Home" now={now} />}
    </div>
  );
}
