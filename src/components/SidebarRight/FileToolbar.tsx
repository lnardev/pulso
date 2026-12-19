import { ChevronsDownUp, Eye, EyeOff, FilePlus, FolderPlus, type LucideIcon, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useAppStore } from "../../store/useAppStore";
import { type EntryKind, NewEntry } from "./NewEntry";

interface Props {
  /** Where a new file or folder goes. */
  folder: string;
  onRefresh: () => void;
  onCollapse: () => void;
}

function Tool({ label, icon: Icon, pressed, onClick }: { label: string; icon: LucideIcon; pressed?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="icon-button" aria-label={label} title={label} aria-pressed={pressed} onClick={onClick}>
      <Icon size={14} aria-hidden />
    </button>
  );
}

/** The file tree's buttons, and the name field of what is being created. */
export function FileToolbar({ folder, onRefresh, onCollapse }: Props) {
  const [creating, setCreating] = useState<EntryKind | null>(null);
  const showHidden = useAppStore((state) => state.showHidden);
  const toggleHidden = useAppStore((state) => state.toggleHidden);

  return (
    <>
      <div className="flex shrink-0 justify-end gap-1 px-2 pt-1">
        <Tool label="Collapse all" icon={ChevronsDownUp} onClick={onCollapse} />
        <Tool label="New file" icon={FilePlus} onClick={() => setCreating("file")} />
        <Tool label="New folder" icon={FolderPlus} onClick={() => setCreating("folder")} />
        <Tool label="Show hidden files" icon={showHidden ? Eye : EyeOff} pressed={showHidden} onClick={toggleHidden} />
        <Tool label="Refresh" icon={RefreshCw} onClick={onRefresh} />
      </div>
      {creating && (
        <NewEntry
          key={`${creating} ${folder}`}
          kind={creating}
          folder={folder}
          onCancel={() => setCreating(null)}
          onCreated={() => {
            setCreating(null);
            onRefresh();
          }}
        />
      )}
    </>
  );
}
