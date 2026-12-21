import { ChevronDown, ChevronRight, Minus, Plus, Undo2 } from "lucide-react";
import { useState } from "react";
import { type Change, CHANGE_MARKS, type ChangeNode, canDiscard, canStage, canUnstage, toggled } from "../../../lib/changes";
import type { ChangedFile } from "../../../lib/tauri";
import { Indent } from "../Indent";
import { LineCounts } from "./LineCounts";

/** The middle of the arrow of a folder: the padding of its row, then half the arrow. */
const ARROW = 16 + 7;

const ROW = "flex w-full items-center gap-2.5 px-4 py-2 text-left text-base hover:bg-hover";

/** What a row can do to its file. */
export interface FileActions {
  disabled: boolean;
  stage: (file: ChangedFile) => void;
  unstage: (file: ChangedFile) => void;
  discard: (file: ChangedFile) => void;
}

interface Actions {
  files: FileActions;
  closed: ReadonlySet<string>;
  toggle: (path: string) => void;
  select: (path: string) => void;
}

/** The changed files by folder. Folders start open. */
export function ChangeTree({ nodes, onSelect, actions }: { nodes: ChangeNode[]; onSelect: (path: string) => void; actions: FileActions }) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());

  const toggle = (path: string): void => setClosed((current) => toggled(current, path));

  return <Level nodes={nodes} actions={{ files: actions, closed, toggle, select: onSelect }} />;
}

function Level({ nodes, actions }: { nodes: ChangeNode[]; actions: Actions }) {
  return (
    <ul>
      {nodes.map((node) =>
        node.kind === "file" ? (
          <li key={node.change.file.path}>
            <FileRow name={node.name} change={node.change} select={actions.select} actions={actions.files} />
          </li>
        ) : (
          <li key={node.path}>
            <button type="button" className={ROW} aria-expanded={!actions.closed.has(node.path)} onClick={() => actions.toggle(node.path)}>
              {actions.closed.has(node.path) ? <ChevronRight size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
              <span className="truncate">{node.name}</span>
              <span className="ml-auto pl-2">
                <LineCounts added={node.added} removed={node.removed} />
              </span>
            </button>
            {!actions.closed.has(node.path) && (
              <Indent arrow={ARROW}>
                <Level nodes={node.children} actions={actions} />
              </Indent>
            )}
          </li>
        ),
      )}
    </ul>
  );
}

function FileRow({ name, change, select, actions }: { name: string; change: Change; select: (path: string) => void; actions: FileActions }) {
  const { file, added, removed, counted } = change;
  const label = file.oldPath ? `${file.oldPath} → ${name}` : name;
  const act = (title: string, Icon: typeof Plus, shown: boolean, run: (file: ChangedFile) => void) =>
    shown && (
      <button type="button" className="icon-button" aria-label={title} title={title} disabled={actions.disabled} onClick={() => run(file)}>
        <Icon size={16} aria-hidden />
      </button>
    );

  return (
    <div className="group flex items-center hover:bg-hover">
      <button type="button" className="flex min-w-0 flex-1 items-center gap-2.5 py-2 pl-4 pr-2 text-left text-base" title={file.path} onClick={() => select(file.path)}>
        <span title={file.kind} className={`w-4 shrink-0 font-mono text-sm ${file.kind === "conflicted" ? "text-red-400" : "text-muted"}`}>
          {CHANGE_MARKS[file.kind]}
        </span>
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
    </div>
  );
}
