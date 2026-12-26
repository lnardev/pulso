import { ChevronsDownUp, Eye, EyeOff, FilePlus, FolderInput, FolderPlus, type LucideIcon, RefreshCw } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import type { EntryKind } from "./NewEntry";

interface Props {
  onCreate: (kind: EntryKind) => void;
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

/** The file tree's buttons. */
export function FileToolbar({ onCreate, onAddFolder, onRefresh, onCollapse }: Props) {
  const showHidden = useAppStore((state) => state.showHidden);
  const toggleHidden = useAppStore((state) => state.toggleHidden);

  return (
    <div className="flex shrink-0 justify-end gap-1 px-2 pb-1">
      <Tool label="Collapse all" icon={ChevronsDownUp} onClick={onCollapse} />
      <Tool label="New file" icon={FilePlus} onClick={() => onCreate("file")} />
      <Tool label="New folder" icon={FolderPlus} onClick={() => onCreate("folder")} />
      <Tool label="Add folder" icon={FolderInput} onClick={onAddFolder} />
      <Tool label="Show hidden files" icon={showHidden ? Eye : EyeOff} pressed={showHidden} onClick={toggleHidden} />
      <Tool label="Refresh" icon={RefreshCw} onClick={onRefresh} />
    </div>
  );
}
