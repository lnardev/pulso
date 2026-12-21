import { Archive, ChevronDown, ChevronRight, Plus } from "lucide-react";
import { type MouseEvent, type ReactNode, useState } from "react";
import { age } from "../../lib/age";
import { confirmAndArchive } from "../../lib/confirmAndArchive";
import { LABELS } from "../../lib/labels";
import { useContextMenu } from "../../lib/useContextMenu";
import { tabLabel, type TerminalTab, useAppStore } from "../../store/useAppStore";
import { NameField } from "../NameField";
import { MachineDetails } from "./MachineDetails";
import { MachineMenu, takeUp } from "./MachineMenu";
import { WorkspaceMenu } from "./WorkspaceMenu";
import { baseName } from "../../lib/paths";

const COLORS = ["bg-sky-700", "bg-violet-700", "bg-emerald-700", "bg-amber-700", "bg-rose-700", "bg-teal-700"];

/** The same project always gets the same colour, whatever it is renamed to. */
function colorOf(path: string | undefined): string {
  const name = path ? baseName(path) : "Home";
  const sum = Array.from(name).reduce((total, letter) => total + (letter.codePointAt(0) ?? 0), 0);
  return COLORS[sum % COLORS.length];
}

function SessionRow({ tab, now }: { tab: TerminalTab; now: number }) {
  const active = useAppStore((state) => state.activeTabId === tab.id);
  const selectTab = useAppStore((state) => state.selectTab);
  const label = useAppStore((state) => tabLabel(tab, state.workspaces));

  return (
    <li className="relative pl-5">
      {/* The branch leaves the trunk under the project's initial, at the middle of the row. */}
      <span data-branch aria-hidden className="pointer-events-none absolute left-3 top-[18px] h-px w-3.5 bg-border" />
      <button
        type="button"
        aria-current={active}
        title={label}
        className={`flex h-9 w-full items-center gap-3 rounded-lg px-3 text-left text-sm ${active ? "bg-hover text-fg" : "text-muted hover:bg-hover"}`}
        onClick={() => selectTab(tab.id)}
      >
        <span role="img" aria-label={tab.exited ? "Process exited" : "Running"} className="sr-only" />
        <span className={`min-w-0 flex-1 truncate ${tab.exited ? "opacity-60" : ""}`}>{label}</span>
        <span className="shrink-0 text-xs text-muted">{age(tab.openedAt, now)}</span>
      </button>
    </li>
  );
}

interface ProjectProps {
  id: string | null;
  name: string;
  path?: string;
  /** A machine rather than a folder of this computer. */
  remote?: boolean;
}

interface RowProps extends ProjectProps {
  open: boolean;
  onFold: () => void;
}

/** A dot would read as the unread mark, so a label is a short bar. */
function Labels({ ids }: { ids: string[] }) {
  return LABELS.filter((label) => ids.includes(label.id)).map(({ id, name, color }) => (
    <span key={id} role="img" aria-label={`${name} label`} className={`h-3 w-1 shrink-0 rounded-full ${color}`} />
  ));
}

/** The project's initial and name, which select it. */
function ProjectName({ id, name, path, unread, labels }: ProjectProps & { unread: boolean; labels: string[] }) {
  const active = useAppStore((state) => state.activeWorkspaceId === id);
  const selectWorkspace = useAppStore((state) => state.selectWorkspace);
  const machine = useAppStore((state) => state.machines.find((entry) => entry.id === id));

  return (
    <button
      type="button"
      title={path ?? name}
      className={`flex h-9 min-w-0 flex-1 items-center gap-2 px-1 text-left text-sm ${active || unread ? "font-medium text-fg" : "text-muted"}`}
      onClick={() => {
        selectWorkspace(id);
        // Choosing a machine also asks it for terminals it kept.
        if (machine) takeUp(machine);
      }}
    >
      <span aria-hidden="true" className={`flex size-4 shrink-0 items-center justify-center rounded text-[10px] uppercase leading-none text-white ${colorOf(path)}`}>
        {Array.from(name)[0]}
      </span>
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

function ProjectRow({ id, name, path, remote, open, onFold }: RowProps) {
  const { workspace, machine, row, named, menu, renaming, close, rename } = useProjectMenu(id);
  const selecting = useAppStore((state) => state.selection !== null);
  const [details, setDetails] = useState(false);
  const stopping = useAppStore((state) => id !== null && state.stopping.has(id));
  const Chevron = open ? ChevronDown : ChevronRight;
  const title = (): ReactNode => {
    if (selecting && id !== null && !remote) return <PickName id={id} name={name} />;
    if (renaming) return <NameField initial={name} label="Workspace name" onDone={named} />;
    return <ProjectName id={id} name={name} path={path} unread={workspace?.unread ?? false} labels={workspace?.labels ?? []} />;
  };

  return (
    <>
      <div className="group flex items-center rounded-lg hover:bg-hover" {...(selecting ? {} : row)}>
        {title()}
        {id !== null && !selecting && <RowAction id={id} name={name} remote={remote} />}
        <button type="button" className="icon-button" aria-label={`Terminals of ${name}`} aria-expanded={open} onClick={onFold}>
          <Chevron size={14} aria-hidden />
        </button>
      </div>
      {stopping && (
        <p role="status" className="px-7 pb-1 text-xs text-muted">
          Stopping…
        </p>
      )}
      {/* Beside the row, so a right click on the menu does not open it again. */}
      {menu && workspace && <WorkspaceMenu workspace={workspace} at={menu} onRename={() => rename(menu.key)} onClose={close} />}
      {menu && machine && <MachineMenu machine={machine} at={menu} onDetails={() => setDetails(true)} onClose={close} />}
      {details && machine && <MachineDetails machine={machine} onClose={() => setDetails(false)} />}
    </>
  );
}

/** A project and, unless folded, its terminals. `id` is `null` for Home. */
export function WorkspaceGroup({ id, name, path, remote, now }: ProjectProps & { now: number }) {
  const tabs = useAppStore((state) => state.tabs);
  const [open, setOpen] = useState(true);
  const mine = tabs.filter((tab) => tab.workspaceId === id);

  return (
    <div role="group" aria-label={name} className="mb-1">
      <ProjectRow id={id} name={name} path={path} remote={remote} open={open} onFold={() => setOpen(!open)} />
      {open && (
        <ul className="relative">
          {/* Down from the initial, and ending at the branch of the last terminal (half a row, 18px, above its end). */}
          {mine.length > 0 && <span data-trunk aria-hidden className="pointer-events-none absolute bottom-[18px] left-3 top-0 w-px bg-border" />}
          {mine.map((tab) => (
            <SessionRow key={tab.id} tab={tab} now={now} />
          ))}
        </ul>
      )}
    </div>
  );
}
