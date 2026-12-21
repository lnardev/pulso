import { ChevronsDownUp, Eye, EyeOff, FilePlus, FolderInput, FolderPlus, type LucideIcon, RefreshCw } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { type EntryKind, NewEntry } from "./NewEntry";

interface Props {
  /** Where a new file or folder goes. */
  folder: string;
  /** What is being created, if anything; the name field of it is shown below. */
  creating: EntryKind | null;
  onCreating: (kind: EntryKind | null) => void;
  onAddFolder: () => void;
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
export function FileToolbar({ folder, creating, onCreating, onAddFolder, onRefresh, onCollapse }: Props) {
  const showHidden = useAppStore((state) => state.showHidden);
  const toggleHidden = useAppStore((state) => state.toggleHidden);

  return (
    <>
      <div className="flex shrink-0 justify-end gap-1 px-2 pt-1">
        <Tool label="Collapse all" icon={ChevronsDownUp} onClick={onCollapse} />
        <Tool label="New file" icon={FilePlus} onClick={() => onCreating("file")} />
        <Tool label="New folder" icon={FolderPlus} onClick={() => onCreating("folder")} />
        <Tool label="Add folder" icon={FolderInput} onClick={onAddFolder} />
        <Tool label="Show hidden files" icon={showHidden ? Eye : EyeOff} pressed={showHidden} onClick={toggleHidden} />
        <Tool label="Refresh" icon={RefreshCw} onClick={onRefresh} />
      </div>
      {creating && (
        <NewEntry
          key={`${creating} ${folder}`}
          kind={creating}
          folder={folder}
          onCancel={() => onCreating(null)}
          onCreated={() => {
            onCreating(null);
            onRefresh();
          }}
        />
      )}
    </>
  );
}
