import { Archive, Circle, Copy, FolderOpen, Pencil, Pin, PinOff, SquareCheck, X } from "lucide-react";
import { useEffect, useState } from "react";
import { confirmAndArchive, confirmAndClose } from "../../lib/confirmAndArchive";
import { copy } from "../../lib/copy";
import { gitBranches, openInFileManager, type Workspace } from "../../lib/tauri";
import { ARCHIVE_KEYS, useArchiveKeys } from "../../lib/useArchiveShortcut";
import { useAppStore } from "../../store/useAppStore";
import { ContextMenu, MenuItem } from "../ContextMenu";
import { LabelMenu } from "./LabelMenu";

/** The branch the folder is on; `null` until known, or outside a repository. */
function useBranch(path: string): string | null {
  const [branch, setBranch] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    // Read before it is asked for: the clipboard only takes what is ready at the click.
    gitBranches(path)
      .then((found) => {
        if (current) setBranch(found.current || null);
      })
      .catch(() => {
        if (current) setBranch(null);
      });
    return () => {
      current = false;
    };
  }, [path]);

  return branch;
}

function reveal(path: string): void {
  openInFileManager(path).catch((error: unknown) => {
    useAppStore.getState().setNotice(`Could not open the folder. ${String(error)}`);
  });
}

interface Props {
  workspace: Workspace;
  at: { x: number; y: number };
  onRename: () => void;
  onClose: () => void;
}

export function WorkspaceMenu({ workspace, at, onRename, onClose }: Props) {
  const { id, name, path, pinned } = workspace;
  const inFront = useAppStore((state) => state.activeWorkspaceId === id);
  const branch = useBranch(path);
  const then = (action: () => void) => (): void => {
    onClose();
    action();
  };
  const { markUnread, togglePinned, toggleSelected } = useAppStore.getState();
  const archive = then(() => void confirmAndArchive(id, name));
  // The keys are only printed, and only listened for, on the project in front.
  useArchiveKeys(inFront ? archive : null);

  return (
    <ContextMenu label="Workspace actions" at={at} onClose={onClose}>
      <MenuItem icon={Copy} label="Copy path" onPick={then(() => copy(path))} />
      <MenuItem icon={Copy} label="Copy branch name" hint={branch ?? undefined} disabled={branch === null} onPick={then(() => copy(branch ?? ""))} />
      <MenuItem icon={Pencil} label="Rename workspace" onPick={onRename} />
      <MenuItem icon={Circle} label="Mark as unread" onPick={then(() => markUnread(id))} />
      <MenuItem icon={pinned ? PinOff : Pin} label={pinned ? "Unpin" : "Pin"} onPick={then(() => togglePinned(id))} />
      <LabelMenu workspace={workspace} />
      <MenuItem icon={FolderOpen} label="Open in file manager" onPick={then(() => reveal(path))} />
      <MenuItem icon={SquareCheck} label="Select" onPick={then(() => toggleSelected(id))} />
      <MenuItem icon={Archive} label="Archive" hint={inFront ? ARCHIVE_KEYS : undefined} onPick={archive} />
      <MenuItem icon={X} label="Close workspace" onPick={then(() => void confirmAndClose(id, name))} />
    </ContextMenu>
  );
}
