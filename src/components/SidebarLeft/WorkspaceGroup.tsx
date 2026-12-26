import { Archive, GitBranch, Plus } from "lucide-react";
import { type MouseEvent, type ReactNode, useState } from "react";
import { confirmAndArchive } from "../../lib/confirmAndArchive";
import { LABELS } from "../../lib/labels";
import { useContextMenu } from "../../lib/useContextMenu";
import { useAppStore } from "../../store/useAppStore";
import { NameField } from "../NameField";
import { MachineDetails } from "./MachineDetails";
import { MachineMenu, takeUp } from "./MachineMenu";
import { Whereabouts, WorktreeWhereabouts } from "./Whereabouts";
import { WorkspaceMenu, type WorktreeDialog } from "./WorkspaceMenu";
import { DeleteWorktreeDialog } from "./DeleteWorktreeDialog";
import { NewWorktreeDialog } from "./NewWorktreeDialog";
import { WorktreesDialog } from "./WorktreesDialog";
import { baseName } from "../../lib/paths";

const COLORS = ["bg-sky-700", "bg-violet-700", "bg-emerald-700", "bg-amber-700", "bg-rose-700", "bg-teal-700"];

/** The same project always gets the same colour, whatever it is renamed to. */
function colorOf(path: string | undefined): string {
  const name = path ? baseName(path) : "Home";
  const sum = Array.from(name).reduce((total, letter) => total + (letter.codePointAt(0) ?? 0), 0);
  return COLORS[sum % COLORS.length];
}

interface ProjectProps {
  id: string | null;
  name: string;
  path?: string;
  /** A machine rather than a folder of this computer. */
  remote?: boolean;
  /** A worktree listed under its project. */
  nested?: boolean;
  /** The first of them, which says what they are. */
  first?: boolean;
}

/** A dot would read as the unread mark, so a label is a short bar. */
function Labels({ ids }: { ids: string[] }) {
  return LABELS.filter((label) => ids.includes(label.id)).map(({ id, name, color }) => (
    <span key={id} role="img" aria-label={`${name} label`} className={`h-3 w-1 shrink-0 rounded-full ${color}`} />
  ));
}

/** The project's initial and name, which select it. */
function ProjectName({ id, name, path, nested, unread, labels }: ProjectProps & { unread: boolean; labels: string[] }) {
  const active = useAppStore((state) => state.activeWorkspaceId === id);
  const selectWorkspace = useAppStore((state) => state.selectWorkspace);
  const machine = useAppStore((state) => state.machines.find((entry) => entry.id === id));

  return (
    <button
      type="button"
      title={path ?? name}
      className={`flex ${nested ? "h-7" : "h-9"} min-w-0 flex-1 items-center gap-2 px-1 text-left text-sm ${active || unread ? "font-medium text-fg" : "text-muted"}`}
      onClick={() => {
        selectWorkspace(id);
        // Choosing a machine also asks it for terminals it kept.
        if (machine) takeUp(machine);
      }}
    >
      {nested ? (
        <GitBranch size={12} aria-hidden className="mx-0.5 shrink-0" />
      ) : (
        <span aria-hidden="true" className={`flex size-4 shrink-0 items-center justify-center rounded text-[10px] uppercase leading-none text-white ${colorOf(path)}`}>
          {Array.from(name)[0]}
        </span>
      )}
      <span className="truncate">{name}</span>
      <Labels ids={labels} />
      {unread && <span role="img" aria-label="Unread" className="size-2 shrink-0 rounded-full bg-accent" />}
    </button>
  );
}

/** The row of a project while several are being selected. */
function PickName({ id, name }: { id: string; name: string }) {
  const picked = useAppStore((state) => state.selection?.includes(id) ?? false);
  const toggleSelected = useAppStore((state) => state.toggleSelected);

  return (
    <label className="flex h-9 min-w-0 flex-1 items-center gap-2 px-1 text-sm">
      <input type="checkbox" className="size-4 shrink-0" checked={picked} onChange={() => toggleSelected(id)} />
      <span className="truncate">{name}</span>
    </label>
  );
}

/** A right click on a project or a machine opens its menu; renaming happens in the row. */
function useProjectMenu(id: string | null) {
  const workspace = useAppStore((state) => state.workspaces.find((entry) => entry.id === id));
  const machine = useAppStore((state) => state.machines.find((entry) => entry.id === id));
  const context = useContextMenu();
  const renameWorkspace = useAppStore((state) => state.renameWorkspace);
  const named = (value: string | null, byKey: boolean): void => {
    if (value !== null && id !== null) renameWorkspace(id, value);
    context.endRename(byKey);
  };
  const row = {
    // A right click must not move the focus: it returns there when the menu closes.
    onMouseDown: (event: MouseEvent) => event.button === 2 && event.preventDefault(),
    onContextMenu: (event: MouseEvent) => {
      // Home has no menu, and the name field keeps the system's own.
      const target = workspace ?? machine;
      if (!target || context.renaming) return;
      event.preventDefault();
      context.open(target.id, event.clientX, event.clientY);
    },
  };
  return { workspace, machine, row, named, ...context };
}

/** The button at the end of a row: a new terminal on a machine, or archiving a project. */
function RowAction({ id, name, remote }: { id: string; name: string; remote?: boolean }) {
  const stopping = useAppStore((state) => state.stopping.has(id));
  if (remote) {
    const openTerminal = (): void => {
      useAppStore.getState().selectWorkspace(id);
      useAppStore.getState().addTab();
    };
    return (
      <button type="button" className="icon-button disabled:opacity-40" aria-label={`New terminal on ${name}`} title="New terminal" disabled={stopping} onClick={openTerminal}>
        <Plus size={14} aria-hidden />
      </button>
    );
  }
  return (
    <button type="button" className="icon-button opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label={`Archive ${name}`} title="Archive workspace" onClick={() => void confirmAndArchive(id, name)}>
      <Archive size={14} aria-hidden />
    </button>
  );
}

/** A project or machine: its name and, for a folder of this computer, where it stands. */
export function WorkspaceGroup({ id, name, path, remote, nested, first }: ProjectProps) {
  const { workspace, machine, row, named, menu, renaming, close, rename } = useProjectMenu(id);
  const active = useAppStore((state) => state.activeWorkspaceId === id);
  const selecting = useAppStore((state) => state.selection !== null);
  const [details, setDetails] = useState(false);
  const [worktrees, setWorktrees] = useState<WorktreeDialog | null>(null);
  const stopping = useAppStore((state) => id !== null && state.stopping.has(id));
  const choose = (): void => {
    if (!selecting) useAppStore.getState().selectWorkspace(id);
  };
  const title = (): ReactNode => {
    if (selecting && id !== null && !remote) return <PickName id={id} name={name} />;
    if (renaming) return <NameField initial={name} label="Workspace name" onDone={named} />;
    return <ProjectName id={id} name={name} path={path} nested={nested} unread={workspace?.unread ?? false} labels={workspace?.labels ?? []} />;
  };

  return (
    <div role="group" aria-label={name} className={`mb-1 ${nested ? "ml-3 border-l border-border pl-1" : ""}`}>
      {first && <p className="px-1 pt-1 text-[10px] font-semibold uppercase tracking-wide text-muted">Worktrees</p>}
      <div className={`group rounded-lg hover:bg-hover ${active ? "bg-hover" : ""}`} {...(selecting ? {} : row)}>
        <div className="flex items-center">
          {title()}
          {id !== null && !selecting && <RowAction id={id} name={name} remote={remote} />}
        </div>
        {path !== undefined && !nested && <Whereabouts path={path} onChoose={choose} />}
        {path !== undefined && nested && <WorktreeWhereabouts path={path} name={name} onChoose={choose} />}
      </div>
      {stopping && (
        <p role="status" className="px-7 pb-1 text-xs text-muted">
          Stopping…
        </p>
      )}
      {/* Beside the row, so a right click on the menu does not open it again. */}
      {menu && workspace && <WorkspaceMenu workspace={workspace} at={menu} onRename={() => rename(menu.key)} onClose={close} onWorktree={setWorktrees} />}
      {worktrees === "new" && workspace && <NewWorktreeDialog workspace={workspace} onClose={() => setWorktrees(null)} />}
      {worktrees === "list" && workspace && <WorktreesDialog workspace={workspace} onClose={() => setWorktrees(null)} onNew={() => setWorktrees("new")} />}
      {worktrees === "delete" && workspace && <DeleteWorktreeDialog workspace={workspace} onClose={() => setWorktrees(null)} />}
      {menu && machine && <MachineMenu machine={machine} at={menu} onDetails={() => setDetails(true)} onClose={close} />}
      {details && machine && <MachineDetails machine={machine} onClose={() => setDetails(false)} />}
    </div>
  );
}
