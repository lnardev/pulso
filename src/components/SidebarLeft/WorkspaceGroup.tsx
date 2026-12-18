import { Archive, ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { age } from "../../lib/age";
import { confirmArchive } from "../../lib/tauri";
import { tabLabel, type TerminalTab, useAppStore } from "../../store/useAppStore";

const COLORS = ["bg-sky-700", "bg-violet-700", "bg-emerald-700", "bg-amber-700", "bg-rose-700", "bg-teal-700"];

/** The same project always gets the same colour. */
function colorOf(name: string): string {
  const sum = Array.from(name).reduce((total, letter) => total + (letter.codePointAt(0) ?? 0), 0);
  return COLORS[sum % COLORS.length];
}

async function archive(id: string, name: string): Promise<void> {
  const running = useAppStore.getState().tabs.some((tab) => tab.workspaceId === id && !tab.exited);
  try {
    if (running && !(await confirmArchive(name))) return;
    useAppStore.getState().archiveWorkspace(id);
  } catch (error) {
    useAppStore.getState().setNotice(`Could not archive ${name}. ${String(error)}`);
  }
}

function SessionRow({ tab, now }: { tab: TerminalTab; now: number }) {
  const active = useAppStore((state) => state.activeTabId === tab.id);
  const selectTab = useAppStore((state) => state.selectTab);
  const dot = tab.exited ? "border border-muted" : "bg-muted";

  return (
    <li>
      <button
        type="button"
        aria-current={active}
        title={tabLabel(tab)}
        className={`flex h-9 w-full items-center gap-3 rounded-lg px-3 text-left text-sm ${active ? "bg-hover text-fg" : "text-muted hover:bg-hover"}`}
        onClick={() => selectTab(tab.id)}
      >
        <span role="img" aria-label={tab.exited ? "Process exited" : "Running"} className={`size-1.5 shrink-0 rounded-full ${dot}`} />
        <span className="min-w-0 flex-1 truncate">{tabLabel(tab)}</span>
        <span className="shrink-0 text-xs text-muted">{age(tab.openedAt, now)}</span>
      </button>
    </li>
  );
}

interface ProjectProps {
  id: string | null;
  name: string;
  path?: string;
}

interface RowProps extends ProjectProps {
  open: boolean;
  onFold: () => void;
}

/** The project's initial and name, its archive button and the fold arrow. */
function ProjectRow({ id, name, path, open, onFold }: RowProps) {
  const active = useAppStore((state) => state.activeWorkspaceId === id);
  const selectWorkspace = useAppStore((state) => state.selectWorkspace);
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <div className="group flex items-center rounded-lg hover:bg-hover">
      <button
        type="button"
        title={path ?? name}
        className={`flex h-9 min-w-0 flex-1 items-center gap-2 px-1 text-left text-sm ${active ? "font-medium text-fg" : "text-muted"}`}
        onClick={() => selectWorkspace(id)}
      >
        <span aria-hidden="true" className={`flex size-5 shrink-0 items-center justify-center rounded text-xs uppercase text-white ${colorOf(name)}`}>
          {Array.from(name)[0]}
        </span>
        <span className="truncate">{name}</span>
      </button>
      {id !== null && (
        <button type="button" className="icon-button opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label={`Archive ${name}`} title="Archive workspace" onClick={() => void archive(id, name)}>
          <Archive size={14} aria-hidden />
        </button>
      )}
      <button type="button" className="icon-button" aria-label={`Terminals of ${name}`} aria-expanded={open} onClick={onFold}>
        <Chevron size={14} aria-hidden />
      </button>
    </div>
  );
}

/** A project and, unless folded, its terminals. `id` is `null` for Home. */
export function WorkspaceGroup({ id, name, path, now }: ProjectProps & { now: number }) {
  const tabs = useAppStore((state) => state.tabs);
  const [open, setOpen] = useState(true);

  return (
    <div role="group" aria-label={name} className="mb-1">
      <ProjectRow id={id} name={name} path={path} open={open} onFold={() => setOpen(!open)} />
      {open && (
        <ul>
          {tabs
            .filter((tab) => tab.workspaceId === id)
            .map((tab) => (
              <SessionRow key={tab.id} tab={tab} now={now} />
            ))}
        </ul>
      )}
    </div>
  );
}
