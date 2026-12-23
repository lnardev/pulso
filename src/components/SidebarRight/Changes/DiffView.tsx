import { useEffect, useMemo, useState } from "react";
import { type ChangeFilter, changeIds, parseDiff } from "../../../lib/changes";
import { commentPath, commentText, sendToTerminal } from "../../../lib/comments";
import { type ChangedFile, gitDiff, gitDiffHead } from "../../../lib/tauri";
import { useAppStore } from "../../../store/useAppStore";
import { useGitStore } from "../../../store/useGitStore";
import { useLineSelection } from "../../../store/useLineSelection";
import { DiffCode, type Picking } from "./DiffCode";

/** Rendering a whole 2 MiB diff would freeze the panel. */
const MAX_LINES = 5000;

interface Side {
  /** `null` for the whole change from the last commit, whatever is staged. */
  staged: boolean | null;
  text: string;
}

/** A modified file, seen whole, has its lines chosen for the commit. */
const picksLines = (file: ChangedFile, filter: ChangeFilter): boolean => filter === "all" && file.kind === "modified";

function useDiffs(root: string, file: ChangedFile, filter: ChangeFilter): { sides: Side[] | null; error: string | null } {
  const [sides, setSides] = useState<Side[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    const wanted = [
      ...(file.staged && filter !== "unstaged" ? [true] : []),
      ...(file.unstaged && filter !== "staged" ? [false] : []),
    ];
    const read: Promise<Side[]> = picksLines(file, filter)
      ? gitDiffHead(root, file.path).then((text) => [{ staged: null, text }])
      : Promise.all(wanted.map(async (staged) => ({ staged, text: await gitDiff(root, file.path, staged) })));
    read
      .then((found) => {
        if (!current) return;
        setSides(found);
        setError(null);
      })
      .catch((failure: unknown) => {
        if (current) setError(String(failure));
      });
    return () => {
      current = false;
    };
  }, [root, file, filter]);

  return { sides, error };
}

/** Where the agent would find the file of the repository in `root`. */
function toldPath(root: string, path: string): string {
  const { workspaces, activeWorkspaceId } = useAppStore.getState();
  const main = workspaces.find((entry) => entry.id === activeWorkspaceId)?.path ?? root;
  const { cwd, status } = useGitStore.getState();
  return commentPath(main, root, cwd === root ? (status?.prefix ?? "") : "", path);
}

export function DiffLines({ root, diff, path, picking }: { root: string; diff: string; path: string; picking?: Picking }) {
  const lines = useMemo(() => parseDiff(diff), [diff]);
  const shown = useMemo(() => lines.slice(0, MAX_LINES), [lines]);
  if (lines.some((line) => line.kind === "meta" && line.text.startsWith("Binary files"))) {
    return <p className="px-3 py-1 text-xs text-muted">Binary file</p>;
  }
  return (
    <>
      <DiffCode lines={shown} path={path} picking={picking} onComment={(line, text) => sendToTerminal(commentText(toldPath(root, path), line, text))} />
      {lines.length > MAX_LINES && <p className="px-3 py-1 text-xs text-muted">Showing the first {MAX_LINES} lines</p>}
    </>
  );
}

/** The whole change of a file, with a box on each line to take it in or out of the commit. */
function PickedDiff({ root, file, text }: { root: string; file: ChangedFile; text: string }) {
  const picked = useLineSelection((state) => state.picks[`${root}\0${file.path}`]);
  const total = useMemo(() => changeIds(parseDiff(text)).ids.filter((id) => id !== null).length, [text]);

  useEffect(() => {
    if (total > 0) useLineSelection.getState().show(root, file.path, text, total);
  }, [root, file.path, text, total]);

  // Until the choice is registered for this very diff, the lines are not offered.
  const picking: Picking | undefined =
    picked?.diff === text ? { skipped: picked.skipped, onToggle: (ids) => useLineSelection.getState().toggle(root, file.path, ids) } : undefined;
  return <DiffLines root={root} diff={text} path={file.path} picking={picking} />;
}

export function DiffView({ root, file, filter }: { root: string; file: ChangedFile; filter: ChangeFilter }) {
  const { sides, error } = useDiffs(root, file, filter);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1">
        <span className="truncate text-xs" title={file.path}>
          {file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
        </span>
      </div>
      {error && (
        <p role="alert" className="break-words px-3 py-1 text-xs text-red-400">
          {error}
        </p>
      )}
      {!error && !sides && <p className="px-3 py-1 text-xs text-muted">Loading diff…</p>}
      <div className="min-h-0 flex-1 overflow-auto pb-2">
        {sides?.map((side) => (
          <div key={String(side.staged)}>
            {sides.length > 1 && <h3 className="px-3 py-1 text-xs text-muted">{side.staged ? "Staged" : "Unstaged"}</h3>}
            {side.staged === null ? <PickedDiff root={root} file={file} text={side.text} /> : <DiffLines root={root} diff={side.text} path={file.path} />}
          </div>
        ))}
      </div>
    </div>
  );
}
