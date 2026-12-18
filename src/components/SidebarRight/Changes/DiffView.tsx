import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { type ChangeFilter, type DiffLineKind, parseDiff } from "../../../lib/changes";
import { type ChangedFile, gitDiff } from "../../../lib/tauri";

/** Rendering a whole 2 MiB diff would freeze the panel. */
const MAX_LINES = 5000;

const LINE_STYLES: Record<DiffLineKind, string> = {
  add: "bg-green-950 text-green-300",
  del: "bg-red-950 text-red-300",
  hunk: "text-accent",
  context: "",
  meta: "text-muted",
};

interface Side {
  staged: boolean;
  text: string;
}

function useDiffs(root: string, file: ChangedFile, filter: ChangeFilter): { sides: Side[] | null; error: string | null } {
  const [sides, setSides] = useState<Side[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    const wanted = [
      ...(file.staged && filter !== "unstaged" ? [true] : []),
      ...(file.unstaged && filter !== "staged" ? [false] : []),
    ];
    Promise.all(wanted.map(async (staged) => ({ staged, text: await gitDiff(root, file.path, staged) })))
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

function Lines({ diff }: { diff: string }) {
  const lines = parseDiff(diff);
  if (lines.some((line) => line.kind === "meta" && line.text.startsWith("Binary files"))) {
    return <p className="px-3 py-1 text-xs text-muted">Binary file</p>;
  }
  return (
    <>
      <pre className="w-max min-w-full select-text font-mono text-xs">
        {lines.slice(0, MAX_LINES).map((line, index) => (
          <div key={index} data-line={line.kind} className={`px-3 ${LINE_STYLES[line.kind]}`}>
            {line.text || " "}
          </div>
        ))}
      </pre>
      {lines.length > MAX_LINES && <p className="px-3 py-1 text-xs text-muted">Showing the first {MAX_LINES} lines</p>}
    </>
  );
}

export function DiffView({ root, file, filter, onBack }: { root: string; file: ChangedFile; filter: ChangeFilter; onBack: () => void }) {
  const { sides, error } = useDiffs(root, file, filter);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-2 py-1">
        <button type="button" className="icon-button" aria-label="Back to changes" title="Back to changes" onClick={onBack}>
          <ArrowLeft size={14} aria-hidden />
        </button>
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
            <Lines diff={side.text} />
          </div>
        ))}
      </div>
    </div>
  );
}
