import { useCallback, useEffect, useState } from "react";
import { gitRestoreStash, gitStashed } from "../../../lib/tauri";
import { useGitStore } from "../../../store/useGitStore";

/** The changes left on `branch` by a switch, and what brings them back. */
function useLeftChanges(root: string, branch: string) {
  const [count, setCount] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const read = useCallback(async (): Promise<void> => {
    try {
      setCount(await gitStashed(root));
    } catch {
      // Not knowing is the same as nothing to offer.
      setCount(0);
    }
  }, [root]);

  useEffect(() => {
    setError(null);
    void read();
  }, [read, branch]);

  const restore = async (): Promise<void> => {
    setError(null);
    try {
      await gitRestoreStash(root);
    } catch (failure) {
      setError(String(failure));
    }
    // Another folder may be shown by now, and its status must stay.
    if (useGitStore.getState().cwd === root) await useGitStore.getState().refresh(root);
    await read();
  };

  return { count, error, restore };
}

/** Offers the changes that were left on this branch, to put them back. */
export function LeftChanges({ root, branch }: { root: string; branch: string }) {
  const { count, error, restore } = useLeftChanges(root, branch);
  if (count === 0) return null;

  return (
    <div className="mx-3 mb-1.5 rounded-md border border-border bg-surface px-3 py-2 text-sm">
      <div role="status" className="flex items-center gap-2">
        <span className="min-w-0 flex-1">
          {count} changed {count === 1 ? "file was" : "files were"} left on <span className="font-mono">{branch}</span>
        </span>
        <button type="button" className="rounded-md border border-border px-2 py-0.5 text-xs hover:bg-hover" onClick={() => void restore()}>
          Restore
        </button>
      </div>
      {error && (
        <p role="alert" className="max-h-24 overflow-auto whitespace-pre-wrap break-words pt-1 text-xs text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
