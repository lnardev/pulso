import { ArchiveRestore } from "lucide-react";
import { useEscape } from "../../lib/useEscape";
import { useAppStore } from "../../store/useAppStore";

/** The window listing the workspaces that were archived, to bring them back. */
export function ArchivedList({ onClose }: { onClose: () => void }) {
  const workspaces = useAppStore((state) => state.workspaces);
  const restoreWorkspace = useAppStore((state) => state.restoreWorkspace);
  const archived = workspaces.filter((workspace) => workspace.archived);

  useEscape(onClose);

  return (
    <div role="dialog" aria-label="Archived workspaces" className="absolute bottom-11 left-2 right-2 z-10 max-h-64 overflow-y-auto rounded-md border border-border bg-surface p-2 text-sm text-muted shadow-lg">
      {archived.length === 0 && <p className="px-1 text-xs">No archived workspaces</p>}
      <ul>
        {archived.map((workspace) => (
          <li key={workspace.id} className="flex h-7 items-center justify-between pl-1">
            <span title={workspace.path} className="truncate">
              {workspace.name}
            </span>
            <button type="button" className="icon-button" aria-label={`Restore ${workspace.name}`} title="Restore" onClick={() => restoreWorkspace(workspace.id)}>
              <ArchiveRestore size={14} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
