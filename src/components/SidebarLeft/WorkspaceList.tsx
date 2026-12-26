import { Plus } from "lucide-react";
import type { Workspace } from "../../lib/tauri";
import { inSidebarOrder, isNested } from "../../lib/workspaceOrder";
import { useAppStore } from "../../store/useAppStore";
import { SectionHeading, useFolded } from "./SectionHeading";
import { SelectionBar } from "./SelectionBar";
import { WorkspaceGroup } from "./WorkspaceGroup";

/** The title of the list, its add button and what went wrong last. */
function Heading({ count }: { count: number }) {
  const notice = useAppStore((state) => state.notice);
  const [folded, toggle] = useFolded("workspaces");
  const add = (): void => {
    // What is added must not stay out of sight.
    if (folded) toggle();
    useAppStore.getState().setAddingProject(true);
  };

  return (
    <>
      <SectionHeading section="workspaces" title="Workspaces" count={count}>
        <button type="button" className="icon-button" aria-label="Add workspace" title="Add workspace" onClick={add}>
          <Plus size={14} aria-hidden />
        </button>
      </SectionHeading>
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
  const [pinnedFolded] = useFolded("pinned");
  const [othersFolded] = useFolded("workspaces");
  const [machinesFolded] = useFolded("machines");
  const visible = inSidebarOrder(workspaces);
  const showHome = visible.length === 0 || tabs.some((tab) => tab.workspaceId === null);
  const pinned = visible.filter((workspace) => workspace.pinned);
  const others = visible.filter((workspace) => !workspace.pinned);
  const group = (workspace: Workspace) => {
    const { id, name, path } = workspace;
    return <WorkspaceGroup key={id} id={id} name={name} path={path} nested={isNested(workspace, workspaces)} first={isNested(workspace, workspaces) && !isNested(visible[visible.indexOf(workspace) - 1]!, workspaces)} />;
  };
  const projects = (listed: Workspace[]): number => listed.filter((workspace) => !isNested(workspace, workspaces)).length;
  // One list, so a project that is pinned moves without being mounted again.
  const rows = [
    pinned.length > 0 && <SectionHeading key="pinned" section="pinned" title="Pinned" count={projects(pinned)} />,
    ...(pinnedFolded ? [] : pinned.map(group)),
    <Heading key="heading" count={projects(others)} />,
    ...(othersFolded ? [] : others.map(group)),
  ];
  const allFolded = othersFolded && (pinned.length === 0 || pinnedFolded) && (machines.length === 0 || machinesFolded);

  return (
    <div className={`overflow-y-auto px-2 ${allFolded ? "shrink-0" : "min-h-0 flex-1"}`}>
      {selection && <SelectionBar picked={visible.filter((workspace) => selection.includes(workspace.id))} />}
      {rows}
      {showHome && !othersFolded && <WorkspaceGroup id={null} name="Home" />}
      {machines.length > 0 && <SectionHeading section="machines" title="Machines" count={machines.length} />}
      {!machinesFolded && machines.map(({ id, name }) => <WorkspaceGroup key={id} id={id} name={name} remote />)}
    </div>
  );
}
