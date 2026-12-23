import { Minus, Plus, SquareArrowRight, SquareDot, SquareMinus, SquarePlus, SquareX, Undo2, type LucideIcon } from "lucide-react";
import { type Change, canDiscard, canStage, canUnstage, parseDiffKey, selectionOf } from "../../../lib/changes";
import type { ChangedFile, ChangeKind } from "../../../lib/tauri";
import { useAppStore } from "../../../store/useAppStore";
import { LineCounts } from "./LineCounts";

/** The square at the end of a row: what happened to the file, and in which colour. */
export const STATUS: Record<ChangeKind, { Icon: LucideIcon; color: string }> = {
  modified: { Icon: SquareDot, color: "text-amber-400" },
  added: { Icon: SquarePlus, color: "text-green-400" },
  untracked: { Icon: SquarePlus, color: "text-green-400" },
  deleted: { Icon: SquareMinus, color: "text-red-400" },
  renamed: { Icon: SquareArrowRight, color: "text-sky-400" },
  conflicted: { Icon: SquareX, color: "text-red-400" },
};

/** What a row can do to its file. */
export interface FileActions {
  disabled: boolean;
  /** The files left out of the commit. */
  excluded: ReadonlySet<string>;
  /** The files in it with some of their lines left out. */
  mixed: ReadonlySet<string>;
  /** Ticks these paths, or unticks them if they all are. */
  tick: (paths: string[]) => void;
  stage: (file: ChangedFile) => void;
  unstage: (file: ChangedFile) => void;
  discard: (file: ChangedFile) => void;
}

/** The box that puts files in the commit. A file with only some of its lines ticked shows a dash. */
export function TickBox({ label, paths, actions }: { label: string; paths: string[]; actions: FileActions }) {
  const state = selectionOf(paths, actions.excluded, actions.mixed);
  return (
    <input
      type="checkbox"
      aria-label={label}
      className="shrink-0"
      checked={state === "all"}
      ref={(box) => {
        if (box) box.indeterminate = state === "some";
      }}
      onChange={() => actions.tick(paths)}
    />
  );
}

/** The changed files, one row each. */
export function ChangeList({ changes, onSelect, actions }: { changes: Change[]; onSelect: (path: string) => void; actions: FileActions }) {
  // The file whose diff is in front, whichever of its sides it shows.
  const shown = useAppStore((state) => parseDiffKey(state.shownFile ?? "")?.path);

  return (
    <ul>
      {changes.map((change) => (
        <li key={change.file.path}>
          <FileRow change={change} current={change.file.path === shown} select={onSelect} actions={actions} />
        </li>
      ))}
    </ul>
  );
}

/** A path with its folder dimmed, which is cut short before the name is. An untracked folder, reported as `name/`, is a name. */
function FilePath({ path }: { path: string }) {
  const trimmed = path.replace(/\/$/, "");
  const start = trimmed.lastIndexOf("/") + 1;
  return (
    <span className="flex min-w-0">
      {start > 0 && <span className="min-w-0 shrink-[1000] truncate text-muted">{trimmed.slice(0, start)}</span>}
      <span className="truncate">{trimmed.slice(start)}</span>
    </span>
  );
}

function FileRow({ change, current, select, actions }: { change: Change; current: boolean; select: (path: string) => void; actions: FileActions }) {
  const { file, added, removed, counted } = change;
  const status = STATUS[file.kind];
  const act = (title: string, Icon: typeof Plus, shown: boolean, run: (file: ChangedFile) => void) =>
    shown && (
      <button type="button" className="icon-button" aria-label={title} title={title} disabled={actions.disabled} onClick={() => run(file)}>
        <Icon size={16} aria-hidden />
      </button>
    );

  return (
    <div data-change className={`group flex items-center pl-4 hover:bg-hover ${current ? "bg-hover" : ""}`}>
      <TickBox label={`Include ${file.path}`} paths={[file.path]} actions={actions} />
      <button type="button" className="flex min-w-0 flex-1 items-center gap-2.5 py-2 pl-2.5 pr-2 text-left text-sm" title={file.path} aria-current={current ? "true" : undefined} onClick={() => select(file.path)}>
        <span data-path className="flex min-w-0">
          {file.oldPath && (
            <>
              <FilePath path={file.oldPath} />
              <span className="shrink-0 whitespace-pre"> → </span>
            </>
          )}
          <FilePath path={file.path} />
        </span>
        {counted && (
          <span className="ml-auto pl-2">
            <LineCounts added={added} removed={removed} />
          </span>
        )}
      </button>
      <span className="mr-2 hidden shrink-0 items-center gap-0.5 group-focus-within:flex group-hover:flex">
        {act("Discard changes", Undo2, canDiscard(file), actions.discard)}
        {act("Unstage", Minus, canUnstage(file), actions.unstage)}
        {act("Stage", Plus, canStage(file), actions.stage)}
      </span>
      <span title={file.kind} className="mr-3 flex shrink-0">
        <status.Icon data-status size={14} aria-hidden className={status.color} />
        <span className="sr-only">{file.kind}</span>
      </span>
    </div>
  );
}
