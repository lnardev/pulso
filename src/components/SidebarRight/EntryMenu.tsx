import { Copy, CopyPlus, FilePlus, FolderOpen, FolderPlus, Pencil, Trash2 } from "lucide-react";
import { copy } from "../../lib/copy";
import { parentPath, relativePath } from "../../lib/paths";
import { confirmDelete, type FileNode, fsDelete, fsDuplicate, openInFileManager } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";
import { ContextMenu, MenuItem } from "../ContextMenu";
import type { EntryKind } from "./NewEntry";

interface Props {
  entry: FileNode;
  /** The top of the tree, which the relative path starts from. */
  root: string;
  at: { x: number; y: number };
  onNew: (kind: EntryKind, folder: string) => void;
  onRename: () => void;
  /** The disk is not as it was: the tree has to be read again. */
  onChanged: () => void;
  onClose: () => void;
}

/** What can be done to a file or folder of the tree. */
export function EntryMenu({ entry, root, at, onNew, onRename, onChanged, onClose }: Props) {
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

  /** `action` says whether it changed anything. */
  const change = (failure: string, action: () => Promise<boolean>): (() => void) =>
    then(() => {
      action()
        .then((changed) => changed && onChanged())
        .catch((error: unknown) => useAppStore.getState().setNotice(`${failure} ${entry.name}. ${String(error)}`));
    });
  const duplicate = change("Could not duplicate", async () => {
    await fsDuplicate(root, entry.path);
    return true;
  });
  const remove = change("Could not delete", async () => {
    if (!(await confirmDelete(entry.name))) return false;
    await fsDelete(root, entry.path);
    return true;
  });

  return (
    <ContextMenu label={entry.isDir ? "Folder actions" : "File actions"} at={at} onClose={onClose}>
      <MenuItem icon={FilePlus} label="New file" onPick={then(() => onNew("file", folder))} />
      <MenuItem icon={FolderPlus} label="New folder" onPick={then(() => onNew("folder", folder))} />
      <hr className="my-1 border-border" />
      <MenuItem icon={Copy} label="Copy path" onPick={then(() => copy(entry.path))} />
      <MenuItem icon={Copy} label="Copy relative path" onPick={then(() => copy(relativePath(root, entry.path)))} />
      <MenuItem icon={FolderOpen} label="Open in file manager" onPick={then(reveal)} />
      <hr className="my-1 border-border" />
      <MenuItem icon={Pencil} label="Rename" onPick={then(onRename)} />
      <MenuItem icon={CopyPlus} label="Duplicate" onPick={duplicate} />
      <hr className="my-1 border-border" />
      <MenuItem icon={Trash2} label="Delete" danger onPick={remove} />
    </ContextMenu>
  );
}
