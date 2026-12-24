import { useState } from "react";
import { gitDeleteBranch } from "../../../lib/tauri";
import { BUTTON, Modal } from "../../TerminalPane/Modal";

interface Props {
  root: string;
  branch: string;
  /** The branch checked out, which is what a merge is measured against. */
  current: string;
  onDeleted: () => void;
  onClose: () => void;
}

/** Deletes the branch, asking a second time when that would lose commits. */
function useDeletion({ root, branch, onDeleted }: Props) {
  const [unmerged, setUnmerged] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async (): Promise<void> => {
    setRunning(true);
    setError(null);
    try {
      if (await gitDeleteBranch(root, branch, unmerged)) return onDeleted();
      setUnmerged(true);
    } catch (failure) {
      setError(String(failure));
    }
    setRunning(false);
  };

  return { unmerged, running, error, remove };
}

export function DeleteBranch(props: Props) {
  const { branch, current, onClose } = props;
  const { unmerged, running, error, remove } = useDeletion(props);

  return (
    <Modal title={`Delete ${branch}?`} onClose={onClose} locked={running}>
      <p className="text-sm text-muted">
        {unmerged ? (
          <>
            <span className="font-mono text-fg">{branch}</span> has commits that are not merged into <span className="font-mono text-fg">{current}</span> or into its branch on the server. Deleting it loses those that are nowhere else.
          </>
        ) : (
          <>
            The local branch <span className="font-mono text-fg">{branch}</span> is removed. Its branch on the server is left as it is.
          </>
        )}
      </p>
      {error && (
        <p role="alert" className="max-h-24 overflow-auto whitespace-pre-wrap break-words text-xs text-red-400">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {/* New buttons for the second question, with the focus back on Cancel. */}
        <button key={`cancel-${unmerged}`} type="button" autoFocus className={BUTTON} disabled={running} onClick={onClose}>
          Cancel
        </button>
        <button
          key={`delete-${unmerged}`}
          type="button"
          className={`${BUTTON} text-red-400`}
          disabled={running}
          // The second click of a double click was aimed at the question before.
          onClick={(event) => event.detail <= 1 && void remove()}
        >
          {unmerged ? "Delete anyway" : "Delete"}
        </button>
      </div>
    </Modal>
  );
}
