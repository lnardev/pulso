import { FolderPlus, GitBranch } from "lucide-react";
import { projectColor } from "../../lib/projectColor";
import { inSidebarOrder, isNested } from "../../lib/workspaceOrder";
import { useAppStore } from "../../store/useAppStore";
import { PanelToggle } from "../PanelToggle";
import { AddProjectDialog } from "./AddProject/AddProjectDialog";
import { takeUp } from "./MachineMenu";

interface RailItemProps {
  id: string | null;
  name: string;
  path?: string;
  nested?: boolean;
  unread?: boolean;
}

/** A project or machine by its initial alone, which selects it. */
function RailItem({ id, name, path, nested, unread }: RailItemProps) {
  const active = useAppStore((state) => state.activeWorkspaceId === id);
  const machine = useAppStore((state) => state.machines.find((entry) => entry.id === id));

  return (
    <li className="relative">
      <button
        type="button"
        aria-label={name}
        aria-current={active || undefined}
        title={path ?? name}
        className={`flex size-8 items-center justify-center rounded-lg hover:bg-hover ${active ? "bg-hover" : "opacity-50 hover:opacity-100"}`}
        onClick={() => {
          useAppStore.getState().selectWorkspace(id);
          // Choosing a machine also asks it for terminals it kept.
          if (machine) takeUp(machine);
        }}
      >
        {nested ? (
          <GitBranch size={14} aria-hidden className="text-muted" />
        ) : (
          <span aria-hidden="true" className={`flex size-5 items-center justify-center rounded text-[11px] uppercase leading-none text-white ${projectColor(path)}`}>
            {Array.from(name)[0]}
          </span>
        )}
      </button>
      {unread && <span role="img" aria-label="Unread" className="pointer-events-none absolute right-0 top-0 size-2 rounded-full bg-accent" />}
    </li>
  );
}

/** The left panel while minimized: the projects stay one click away. */
export function SidebarRail() {
  const workspaces = useAppStore((state) => state.workspaces);
  const machines = useAppStore((state) => state.machines);
  const adding = useAppStore((state) => state.addingProject);
  const hasHomeTabs = useAppStore((state) => state.tabs.some((tab) => tab.workspaceId === null));
  const visible = inSidebarOrder(workspaces);

  return (
    <section aria-label="Minimized workspaces" className="flex h-full flex-col items-center gap-1 bg-bg pb-2">
      {/* Left empty for the macOS window buttons. */}
      <div data-tauri-drag-region className="h-9 w-full shrink-0" />
      <PanelToggle side="left" />
      <ul className="flex min-h-0 flex-col items-center gap-1 overflow-y-auto py-1 [scrollbar-width:none]">
        {visible.map((workspace) => (
          <RailItem key={workspace.id} id={workspace.id} name={workspace.name} path={workspace.path} unread={workspace.unread} nested={isNested(workspace, workspaces)} />
        ))}
        {(visible.length === 0 || hasHomeTabs) && <RailItem id={null} name="Home" />}
        {machines.map(({ id, name }) => (
          <RailItem key={id} id={id} name={name} />
        ))}
      </ul>
      <button type="button" className="icon-button mt-auto shrink-0" aria-label="Add project" title="Add project" onClick={() => useAppStore.getState().setAddingProject(true)}>
        <FolderPlus size={18} aria-hidden />
      </button>
      {adding && <AddProjectDialog onClose={() => useAppStore.getState().setAddingProject(false)} />}
    </section>
  );
}
