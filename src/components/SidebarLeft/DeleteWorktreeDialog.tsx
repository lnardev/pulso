import { useEffect, useState } from "react";
import { isInside } from "../../lib/paths";
import { gitWorktreeInspect, gitWorktreeRemove, ptyEnd, type Leftovers, type Workspace } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";
import { BUTTON, Modal } from "../TerminalPane/Modal";

interface Props {
  workspace: Workspace;
  onClose: () => void;
}

/** The workspaces that go with the folder: this one and any opened inside it. */
function goingWith(workspace: Workspace, root: string | undefined): string[] {
  const { workspaces } = useAppStore.getState();
  return workspaces.filter((entry) => entry.id === workspace.id || (root !== undefined && isInside(root, entry.path))).map((entry) => entry.id);
}

/** Ends what runs in the folder, and waits, so that nothing writes there any more. Answers whether there was any. */
async function endTerminals(ids: readonly string[]): Promise<boolean> {
  const { tabs, closeTab } = useAppStore.getState();
  const inFolder = tabs.filter((tab) => tab.workspaceId !== null && ids.includes(tab.workspaceId));
  await Promise.all(inFolder.flatMap((tab) => (tab.sessionId === null ? [] : [ptyEnd(tab.sessionId)])));
  for (const tab of inFolder) closeTab(tab.id);
  return inFolder.length > 0;
}

/** Takes off the list what was in a folder that is gone. */
function forget(ids: readonly string[], root: string): void {
  const { removeWorkspace, removeFolder, workspaces } = useAppStore.getState();
  ids.forEach(removeWorkspace);
  for (const other of workspaces) {
    for (const folder of (other.folders ?? []).filter((entry) => isInside(root, entry))) removeFolder(other.id, folder);
  }
}

/** Whether there is something to lose or to say that was not on screen. */
const differs = (shown: Leftovers | null | undefined, fresh: Leftovers | null): boolean => JSON.stringify(shown) !== JSON.stringify(fresh);

/** Reads what the folder holds, and reads it again before deleting anything. */
function useRemoval({ workspace, onClose }: Props) {
  // `undefined` while it is being read, `null` when there is no worktree left.
  const [found, setFound] = useState<Leftovers | null | undefined>(undefined);
  const [asking, setAsking] = useState(false);
  // Raised with each new question, which puts the focus back on Cancel.
  const [question, setQuestion] = useState(0);
  const [running, setRunning] = useState(false);
  const [ended, setEnded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    gitWorktreeInspect(workspace.path)
      .then((read) => current && setFound(read))
      .catch((reason: unknown) => current && setError(String(reason)));
    return () => {
      current = false;
    };
  }, [workspace.path]);

  /** The folder as it is now, or `null` when the user has to look at it again first. */
  const confirmed = async (shown: Leftovers | null | undefined): Promise<Leftovers | null> => {
    const fresh = await gitWorktreeInspect(workspace.path);
    setFound(fresh);
    if (!fresh || fresh.refusal !== null) return null;
    const unasked = fresh.changes.length > 0 && !asking;
    if (!unasked && !differs(shown, fresh)) return fresh;
    setAsking(fresh.changes.length > 0);
    setQuestion((count) => count + 1);
    return null;
  };

  const remove = async (): Promise<void> => {
    setRunning(true);
    setError(null);
    try {
      const agreed = await confirmed(found);
      if (!agreed) return setRunning(false);
      const ids = goingWith(workspace, agreed.root);
      if (await endTerminals(ids)) setEnded(true);
      // They may have written something while they were ending.
      const last = await confirmed(agreed);
      if (!last) return setRunning(false);
      await gitWorktreeRemove(workspace.path, last.changes.length > 0);
      forget(ids, last.root);
      onClose();
    } catch (failure) {
      setError(String(failure));
      setRunning(false);
    }
  };

  return { found, asking, question, ended, running, error, remove };
}

/** What is about to be lost and what stays. */
function Consequences({ workspace, found, asking, ended }: { workspace: Workspace; found: Leftovers; asking: boolean; ended: boolean }) {
  const { tabs, files, drafts } = useAppStore.getState();
  const ids = goingWith(workspace, found.root);
  const running = tabs.some((tab) => tab.workspaceId !== null && ids.includes(tab.workspaceId) && !tab.exited);
  const unsaved = files.filter((file) => ids.includes(file.workspaceId) && file.path in drafts).length;

  return (
    <div className="flex flex-col gap-2 text-sm text-muted">
      <p>
        This folder is deleted: <span className="select-text break-all font-mono text-fg">{found.root}</span>
      </p>
      <p>{found.branch === null ? "Its commits stay in the repository." : `The branch ${found.branch} is kept.`}</p>
      {found.ignored.length > 0 && (
        <div>
          <p>Ignored files that are deleted too:</p>
          <ul className="max-h-32 overflow-auto font-mono text-xs text-fg">
            {found.ignored.map((path) => (
              <li key={path} className="break-all">
                {path}
              </li>
            ))}
          </ul>
        </div>
      )}
      {running && <p>Its running terminals are closed.</p>}
      {ended && <p>Its terminals have been closed, and Cancel does not bring them back.</p>}
      {unsaved > 0 && <p className="text-red-400">{unsaved} unsaved in the editor will be lost.</p>}
      {asking && (
        <div className="text-red-400">
          <p>
            It has {found.changes.length} {found.changes.length === 1 ? "path" : "paths"} with uncommitted changes, which are lost for good:
          </p>
          <ul className="max-h-32 overflow-auto font-mono text-xs">
            {found.changes.map((path) => (
              <li key={path} className="break-all">
                {path}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Deletes a linked worktree, asking a second time when that would lose changes. */
export function DeleteWorktreeDialog({ workspace, onClose }: Props) {
  const { found, asking, question, ended, running, error, remove } = useRemoval({ workspace, onClose });
  const gone = found === null;
  const failure = found?.refusal ?? error;
  const close = (): void => {
    useAppStore.getState().removeWorkspace(workspace.id);
    onClose();
  };

  return (
    <Modal title={`Delete worktree ${workspace.name}?`} onClose={onClose} locked={running}>
      {found === undefined && !error && <p className="text-sm text-muted">Reading…</p>}
      {gone && <p className="text-sm text-muted">This folder is no longer a linked worktree. Only the workspace is closed.</p>}
      {found && found.refusal === null && <Consequences workspace={workspace} found={found} asking={asking} ended={ended} />}
      {failure && (
        <p role="alert" className="max-h-24 select-text overflow-auto whitespace-pre-wrap break-words text-xs text-red-400">
          {failure}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {/* New buttons for the second question, with the focus back on Cancel. */}
        <button key={`cancel-${question}`} type="button" autoFocus className={BUTTON} disabled={running} onClick={onClose}>
          Cancel
        </button>
        {gone && (
          <button type="button" className={BUTTON} onClick={close}>
            Close workspace
          </button>
        )}
        {found && found.refusal === null && (
          <button
            key={`delete-${question}`}
            type="button"
            className={`${BUTTON} text-red-400`}
            disabled={running}
            // The second click of a double click was aimed at the question before.
            onClick={(event) => event.detail <= 1 && void remove()}
          >
            {asking ? "Delete anyway" : "Delete"}
          </button>
        )}
      </div>
    </Modal>
  );
}
