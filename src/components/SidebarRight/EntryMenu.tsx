import { Copy, FilePlus, FolderOpen, FolderPlus } from "lucide-react";
import { copy } from "../../lib/copy";
import { parentPath, relativePath } from "../../lib/paths";
import { type FileNode, openInFileManager } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";
import { ContextMenu, MenuItem } from "../ContextMenu";
import type { EntryKind } from "./NewEntry";

interface Props {
  entry: FileNode;
  /** The top of the tree, which the relative path starts from. */
  root: string;
  at: { x: number; y: number };
  onNew: (kind: EntryKind, folder: string) => void;
  onClose: () => void;
}

/** What can be done to a file or folder of the tree. */
export function EntryMenu({ entry, root, at, onNew, onClose }: Props) {
  // A new entry goes into the folder, or next to the file.
  const folder = entry.isDir ? entry.path : parentPath(entry.path);
  const then = (action: () => void) => (): void => {
    onClose();
    action();
  };
  const reveal = (): void => {
    // Only a folder is handed over: opening a file could start a program.
    openInFileManager(folder).catch((error: unknown) => {
      useAppStore.getState().setNotice(`Could not open the folder. ${String(error)}`);
    });
  };

  return (
    <ContextMenu label={entry.isDir ? "Folder actions" : "File actions"} at={at} onClose={onClose}>
      <MenuItem icon={FilePlus} label="New file" onPick={then(() => onNew("file", folder))} />
      <MenuItem icon={FolderPlus} label="New folder" onPick={then(() => onNew("folder", folder))} />
      <hr className="my-1 border-border" />
      <MenuItem icon={Copy} label="Copy path" onPick={then(() => copy(entry.path))} />
      <MenuItem icon={Copy} label="Copy relative path" onPick={then(() => copy(relativePath(root, entry.path)))} />
      <MenuItem icon={FolderOpen} label="Open in file manager" onPick={then(reveal)} />
    </ContextMenu>
  );
}
