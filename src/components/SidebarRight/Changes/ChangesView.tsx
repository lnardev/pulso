import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { buildChangeTree, type ChangeFilter, totals, visibleChanges } from "../../../lib/changes";
import type { GitStatus } from "../../../lib/tauri";
import { useGitStore } from "../../../store/useGitStore";
import { ChangeTree } from "./ChangeTree";
import { DiffView } from "./DiffView";
import { LineCounts } from "./LineCounts";

const FILTERS: Record<ChangeFilter, string> = { all: "All changes", staged: "Staged", unstaged: "Unstaged" };

function noteFor(status: GitStatus | null | undefined): string | null {
  if (status === undefined) return "Loading changes…";
  return status === null ? "Not a git repository" : null;
}

export function ChangesView({ root }: { root: string }) {
  const { cwd, status: stored, error, refresh } = useGitStore();
  // Until this folder's first answer, the stored status belongs to another one.
  const status = cwd === root ? stored : undefined;
  const note = error ?? noteFor(status);

  useEffect(() => {
    void refresh(root);
  }, [root, refresh]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-3 py-1 text-xs">
        {status && <span className="truncate font-mono">{status.branch}</span>}
        {status?.upstream && (
          <span className="shrink-0 text-muted">
            ↑{status.ahead} ↓{status.behind}
          </span>
        )}
        <button type="button" className="icon-button ml-auto" aria-label="Refresh changes" title="Refresh changes" onClick={() => void refresh(root)}>
          <RefreshCw size={14} aria-hidden />
        </button>
      </div>
      {note && (
        <p role={error ? "alert" : undefined} className={`break-words px-3 py-2 text-sm ${error ? "text-red-400" : "text-muted"}`}>
          {note}
        </p>
      )}
      {!note && status && <Changes root={root} status={status} />}
    </div>
  );
}

function Changes({ root, status }: { root: string; status: GitStatus }) {
  const [filter, setFilter] = useState<ChangeFilter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const changes = visibleChanges(status.files, filter);
  const open = changes.find((change) => change.file.path === selected);

  return (
    <>
      <div role="group" aria-label="Summary" className="flex shrink-0 items-center justify-between gap-2 px-3 py-1">
        <select aria-label="Filter changes" className="rounded-md bg-bg text-xs" value={filter} onChange={(event) => setFilter(event.target.value as ChangeFilter)}>
          {Object.entries(FILTERS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <LineCounts {...totals(changes)} />
      </div>
      {open && <DiffView root={root} file={open.file} filter={filter} onBack={() => setSelected(null)} />}
      {!open && changes.length === 0 && <p className="px-3 py-2 text-sm text-muted">No changes</p>}
      {/* Hidden while a diff is open, so closed folders stay closed. */}
      <div hidden={Boolean(open)} className="min-h-0 flex-1 overflow-auto px-2 pb-2">
        <ChangeTree nodes={buildChangeTree(changes)} onSelect={setSelected} />
      </div>
    </>
  );
}
