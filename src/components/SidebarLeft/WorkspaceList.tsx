import { Plus } from "lucide-react";
import type { Workspace } from "../../lib/tauri";
import { useNow } from "../../lib/useNow";
import { useAppStore } from "../../store/useAppStore";
import { SelectionBar } from "./SelectionBar";
import { WorkspaceGroup } from "./WorkspaceGroup";

/** The title of the list, its add button and what went wrong last. */
function Heading() {
  const notice = useAppStore((state) => state.notice);

  return (
    <>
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
    </>
  );
}

export function WorkspaceList() {
  const workspaces = useAppStore((state) => state.workspaces);
  const tabs = useAppStore((state) => state.tabs);
  const selection = useAppStore((state) => state.selection);
  const machines = useAppStore((state) => state.machines);
  const visible = workspaces.filter((workspace) => !workspace.archived);
  const showHome = visible.length === 0 || tabs.some((tab) => tab.workspaceId === null);
  // One clock for every terminal's age.
  const now = useNow(30_000);
  const pinned = visible.filter((workspace) => workspace.pinned);
  const group = ({ id, name, path }: Workspace) => <WorkspaceGroup key={id} id={id} name={name} path={path} now={now} />;
  // One list, so a project that is pinned moves without losing whether it was folded.
  const rows = [
    pinned.length > 0 && (
      <h2 key="pinned" className="py-1 pl-1 text-xs text-muted">
        Pinned
      </h2>
    ),
    ...pinned.map(group),
    <Heading key="heading" />,
    ...visible.filter((workspace) => !workspace.pinned).map(group),
  ];

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2">
      {selection && <SelectionBar picked={visible.filter((workspace) => selection.includes(workspace.id))} />}
      {rows}
      {showHome && <WorkspaceGroup id={null} name="Home" now={now} />}
      {machines.length > 0 && <h2 className="py-1 pl-1 text-xs text-muted">Machines</h2>}
      {machines.map(({ id, name }) => (
        <WorkspaceGroup key={id} id={id} name={name} now={now} remote />
      ))}
    </div>
  );
}
