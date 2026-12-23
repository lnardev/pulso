import { useEffect, useState } from "react";
import { gitCommitDiff, gitCommitFiles } from "../../../lib/tauri";
import { DiffLines } from "./DiffView";

/** The diff text of one file of a commit, or why it could not be read. */
function useCommitDiff(root: string, hash: string, path: string): { diff: string | null; error: string | null } {
  const [state, setState] = useState<{ diff: string | null; error: string | null }>({ diff: null, error: null });

  useEffect(() => {
    let current = true;
    setState({ diff: null, error: null });
    // The commit's own list says where a renamed file came from.
    gitCommitFiles(root, hash)
      .then((files) => gitCommitDiff(root, hash, path, files.find((file) => file.path === path)?.oldPath ?? null))
      .then((diff) => current && setState({ diff, error: null }))
      .catch((failure: unknown) => current && setState({ diff: null, error: String(failure) }));
    return () => {
      current = false;
    };
  }, [root, hash, path]);

  return state;
}

/** The diff of one file as a commit made it. */
export function CommitDiffTab({ root, hash, path }: { root: string; hash: string; path: string }) {
  const { diff, error } = useCommitDiff(root, hash, path);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1">
        <span className="truncate text-xs" title={path}>
          {path} · {hash.slice(0, 7)}
        </span>
      </div>
      {error && (
        <p role="alert" className="break-words px-3 py-1 text-xs text-red-400">
          {error}
        </p>
      )}
      {!error && diff === null && <p className="px-3 py-1 text-xs text-muted">Loading diff…</p>}
      <div className="min-h-0 flex-1 overflow-auto pb-2">{diff !== null && <DiffLines root={root} diff={diff} path={path} />}</div>
    </div>
  );
}
