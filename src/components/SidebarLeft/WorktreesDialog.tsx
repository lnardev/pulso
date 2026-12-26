import { useEffect, useState } from "react";
import { openWorktree } from "../../lib/openProject";
import { relativePath, slashed } from "../../lib/paths";
import { gitWorktreeList, type Workspace, type Worktree } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";
import { BUTTON, Modal } from "../TerminalPane/Modal";

const inside = (folder: string, path: string): boolean => path === folder || relativePath(folder, path) !== path;

/** The deepest worktree holding `path`, since one may sit inside another. */
function holderOf(trees: readonly Worktree[], path: string): Worktree | undefined {
  const written = slashed(path);
  return trees.filter((tree) => inside(slashed(tree.path), written)).sort((a, b) => b.path.length - a.path.length)[0];
}

interface Props {
  workspace: Workspace;
  onClose: () => void;
  /** Asks for a new one instead. */
  onNew: () => void;
}

/** Every worktree of the repository, whoever made it; choosing one opens it. */
export function WorktreesDialog({ workspace, onClose, onNew }: Props) {
  const [trees, setTrees] = useState<Worktree[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    gitWorktreeList(workspace.path)
      .then((found) => current && setTrees(found))
      .catch((reason: unknown) => current && setFailure(String(reason)));
    return () => {
      current = false;
    };
  }, [workspace.path]);

  const choose = (tree: Worktree): void => {
    const { workspaces } = useAppStore.getState();
    // The folder itself comes before one inside it.
    const openOn = (wanted: Worktree | undefined): Workspace | undefined =>
      wanted &&
      (workspaces.find((entry) => slashed(entry.path) === slashed(wanted.path)) ??
        workspaces.find((entry) => holderOf(trees ?? [], entry.path) === wanted));
    const project = openOn(trees?.find((entry) => entry.main))?.id ?? workspace.worktreeOf ?? workspace.id;
    openWorktree(openOn(tree)?.path ?? tree.path, tree.main ? undefined : project);
    onClose();
  };

  return (
    <Modal title="Worktrees" onClose={onClose}>
      {failure && (
        <p role="alert" className="select-text break-words text-xs text-red-400">
          {failure}
        </p>
      )}
      {!trees && !failure && <p className="text-sm text-muted">Reading…</p>}
      <ul className="flex flex-col gap-1">
        {trees?.map((tree) => (
          <li key={tree.path}>
            <button type="button" className="flex w-full flex-col rounded-md px-2 py-1.5 text-left hover:bg-hover disabled:opacity-50 disabled:hover:bg-transparent" disabled={tree.missing} title={tree.path} onClick={() => choose(tree)}>
              <span className="flex items-center gap-2 text-sm">
                <span className="truncate">{tree.branch ?? tree.commit}</span>
                {tree.main && <span className="text-xs text-muted">main checkout</span>}
                {tree.missing && <span className="text-xs text-red-400">missing</span>}
              </span>
              <span className="truncate text-xs text-muted">{tree.path}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="flex justify-end">
        <button type="button" className={BUTTON} onClick={onNew}>
          New worktree…
        </button>
      </div>
    </Modal>
  );
}
