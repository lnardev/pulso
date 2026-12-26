import { Archive, Circle, Copy, FolderGit2, FolderOpen, GitBranchPlus, Pencil, Pin, PinOff, SquareCheck, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { confirmAndArchive, confirmAndClose } from "../../lib/confirmAndArchive";
import { copy } from "../../lib/copy";
import { gitBranches, gitWorktreeLinked, openInFileManager, type Workspace } from "../../lib/tauri";
import { ARCHIVE_KEYS, useArchiveKeys } from "../../lib/useArchiveShortcut";
import { useAppStore } from "../../store/useAppStore";
import { ContextMenu, MenuItem } from "../ContextMenu";
import { LabelMenu } from "./LabelMenu";

interface Repository {
  /** The branch the folder is on; `null` until known, or outside a repository. */
  branch: string | null;
  /** Whether there is a commit a worktree could start from. */
  commits: boolean;
}

const UNKNOWN: Repository = { branch: null, commits: false };

function useRepository(path: string): Repository {
  const [repository, setRepository] = useState(UNKNOWN);

  useEffect(() => {
    let current = true;
    // Read before it is asked for: the clipboard only takes what is ready at the click.
    gitBranches(path)
      .then((found) => {
        if (current) setRepository({ branch: found.current || null, commits: found.local.length + found.remote.length > 0 });
      })
      .catch(() => {
        if (current) setRepository(UNKNOWN);
      });
    return () => {
      current = false;
    };
  }, [path]);

  return repository;
}

/** Whether git says the folder is a linked worktree; `null` when it is gone. */
function useLinked(path: string): boolean | null {
  const [linked, setLinked] = useState<boolean | null>(false);

  useEffect(() => {
    let current = true;
    gitWorktreeLinked(path)
      .then((found) => current && setLinked(found))
      .catch(() => current && setLinked(false));
    return () => {
      current = false;
    };
  }, [path]);

  return linked;
}

function reveal(path: string): void {
  openInFileManager(path).catch((error: unknown) => {
    useAppStore.getState().setNotice(`Could not open the folder. ${String(error)}`);
  });
}

export type WorktreeDialog = "new" | "list" | "delete";

interface Props {
  workspace: Workspace;
  at: { x: number; y: number };
  onRename: () => void;
  onClose: () => void;
  onWorktree: (dialog: WorktreeDialog) => void;
}

export function WorkspaceMenu({ workspace, at, onRename, onClose, onWorktree }: Props) {
  const { id, name, path, pinned } = workspace;
  const inFront = useAppStore((state) => state.activeWorkspaceId === id);
  const { branch, commits } = useRepository(path);
  const linked = useLinked(path);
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
      <MenuItem icon={GitBranchPlus} label="New worktree…" disabled={!commits} onPick={then(() => onWorktree("new"))} />
      <MenuItem icon={FolderGit2} label="Worktrees…" disabled={!commits} onPick={then(() => onWorktree("list"))} />
      <MenuItem icon={Pencil} label="Rename workspace" onPick={onRename} />
      <MenuItem icon={Circle} label="Mark as unread" onPick={then(() => markUnread(id))} />
      <MenuItem icon={pinned ? PinOff : Pin} label={pinned ? "Unpin" : "Pin"} onPick={then(() => togglePinned(id))} />
      <LabelMenu workspace={workspace} />
      <MenuItem icon={FolderOpen} label="Open in file manager" onPick={then(() => reveal(path))} />
      <MenuItem icon={SquareCheck} label="Select" onPick={then(() => toggleSelected(id))} />
      <MenuItem icon={Archive} label="Archive" hint={inFront ? ARCHIVE_KEYS : undefined} onPick={archive} />
      <MenuItem icon={X} label="Close workspace" onPick={then(() => void confirmAndClose(id, name))} />
      {(linked === true || (linked === null && workspace.worktreeOf !== undefined)) && <MenuItem icon={Trash2} label="Delete worktree…" onPick={then(() => onWorktree("delete"))} />}
    </ContextMenu>
  );
}
