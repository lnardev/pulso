import { ArchiveRestore, ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { useAppStore } from "../../store/useAppStore";

export function ArchivedList() {
  const workspaces = useAppStore((state) => state.workspaces);
  const restoreWorkspace = useAppStore((state) => state.restoreWorkspace);
  const [open, setOpen] = useState(false);
  const archived = workspaces.filter((workspace) => workspace.archived);
  if (archived.length === 0) return null;
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <div className="mt-2">
      <button type="button" aria-expanded={open} className="flex h-7 items-center gap-1 px-1 text-xs text-muted" onClick={() => setOpen(!open)}>
        <Chevron size={12} aria-hidden />
        Archived ({archived.length})
      </button>
      {open && (
        <ul>
          {archived.map((workspace) => (
            <li key={workspace.id} className="flex h-7 items-center justify-between pl-5 pr-1 text-sm text-muted">
              <span title={workspace.path} className="truncate">
                {workspace.name}
              </span>
              <button
                type="button"
                className="icon-button"
                aria-label={`Restore ${workspace.name}`}
                title="Restore"
                onClick={() => restoreWorkspace(workspace.id)}
              >
                <ArchiveRestore size={14} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
