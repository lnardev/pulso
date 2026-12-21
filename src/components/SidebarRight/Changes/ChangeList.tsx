import { ChevronDown, ChevronRight, Minus, Plus, SquareArrowRight, SquareDot, SquareMinus, SquarePlus, SquareX, Undo2, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { type Change, type ChangeGroup, canDiscard, canStage, canUnstage, selectionOf, toggled } from "../../../lib/changes";
import type { ChangedFile, ChangeKind } from "../../../lib/tauri";
import { Indent } from "../Indent";
import { LineCounts } from "./LineCounts";

/** The middle of the arrow of a folder: the padding of its row, then half the arrow. */
const ARROW = 16 + 7;

/** The square at the end of a row: what happened to the file, and in which colour. */
const STATUS: Record<ChangeKind, { Icon: LucideIcon; color: string }> = {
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

/** The box that puts files in the commit. A folder with only some of them ticked shows a dash. */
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

/** The changed files by the whole folder they are in. Folders start open. */
export function ChangeList({ groups, onSelect, actions }: { groups: ChangeGroup[]; onSelect: (path: string) => void; actions: FileActions }) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());

  const toggle = (folder: string): void => setClosed((current) => toggled(current, folder));

  return (
    <ul>
      {groups.map((group) =>
        group.folder === "" ? (
          group.changes.map((change) => (
            <li key={change.file.path}>
              <FileRow name={nameOf(change.file.path)} change={change} select={onSelect} actions={actions} />
            </li>
          ))
        ) : (
          <li key={group.folder}>
            <div className="flex items-center pl-4 hover:bg-hover">
              <TickBox label={`Include folder ${group.folder}`} paths={group.changes.map((change) => change.file.path)} actions={actions} />
              <button type="button" className="flex min-w-0 flex-1 items-center gap-2.5 py-2 pl-2.5 pr-4 text-left text-base" aria-expanded={!closed.has(group.folder)} title={group.folder} onClick={() => toggle(group.folder)}>
                {closed.has(group.folder) ? <ChevronRight size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
                <span className="truncate">{group.folder}</span>
                <span className="ml-auto pl-2">
                  <LineCounts added={group.added} removed={group.removed} />
                </span>
              </button>
            </div>
            {!closed.has(group.folder) && (
              <Indent arrow={ARROW}>
                <ul>
                  {group.changes.map((change) => (
                    <li key={change.file.path}>
                      <FileRow name={nameOf(change.file.path)} change={change} select={onSelect} actions={actions} />
                    </li>
                  ))}
                </ul>
              </Indent>
            )}
          </li>
        ),
      )}
    </ul>
  );
}

/** The last name of a path; an untracked folder, reported as `name/`, keeps its name. */
const nameOf = (path: string): string => path.replace(/\/$/, "").split("/").pop() ?? path;

function FileRow({ name, change, select, actions }: { name: string; change: Change; select: (path: string) => void; actions: FileActions }) {
  const { file, added, removed, counted } = change;
  const status = STATUS[file.kind];
  const label = file.oldPath ? `${file.oldPath} → ${name}` : name;
  const act = (title: string, Icon: typeof Plus, shown: boolean, run: (file: ChangedFile) => void) =>
    shown && (
      <button type="button" className="icon-button" aria-label={title} title={title} disabled={actions.disabled} onClick={() => run(file)}>
        <Icon size={16} aria-hidden />
      </button>
    );

  return (
    <div data-change className="group flex items-center pl-4 hover:bg-hover">
      <TickBox label={`Include ${file.path}`} paths={[file.path]} actions={actions} />
      <button type="button" className="flex min-w-0 flex-1 items-center gap-2.5 py-2 pl-2.5 pr-2 text-left text-base" title={file.path} onClick={() => select(file.path)}>
        <span className="truncate">{label}</span>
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
