import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { type Change, CHANGE_MARKS, type ChangeNode, toggled } from "../../../lib/changes";
import { Indent } from "../Indent";
import { LineCounts } from "./LineCounts";

/** The middle of the arrow of a folder: the padding of its row, then half the arrow. */
const ARROW = 16 + 6;

const ROW = "flex w-full items-center gap-2.5 px-4 py-1.5 text-left text-sm hover:bg-hover";

interface Actions {
  closed: ReadonlySet<string>;
  toggle: (path: string) => void;
  select: (path: string) => void;
}

/** The changed files by folder. Folders start open. */
export function ChangeTree({ nodes, onSelect }: { nodes: ChangeNode[]; onSelect: (path: string) => void }) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());

  const toggle = (path: string): void => setClosed((current) => toggled(current, path));

  return <Level nodes={nodes} actions={{ closed, toggle, select: onSelect }} />;
}

function Level({ nodes, actions }: { nodes: ChangeNode[]; actions: Actions }) {
  return (
    <ul>
      {nodes.map((node) =>
        node.kind === "file" ? (
          <li key={node.change.file.path}>
            <FileRow name={node.name} change={node.change} select={actions.select} />
          </li>
        ) : (
          <li key={node.path}>
            <button type="button" className={ROW} aria-expanded={!actions.closed.has(node.path)} onClick={() => actions.toggle(node.path)}>
              {actions.closed.has(node.path) ? <ChevronRight size={12} aria-hidden /> : <ChevronDown size={12} aria-hidden />}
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

function FileRow({ name, change, select }: { name: string; change: Change; select: (path: string) => void }) {
  const { file, added, removed, counted } = change;
  const label = file.oldPath ? `${file.oldPath} → ${name}` : name;

  return (
    <button type="button" className={ROW} title={file.path} onClick={() => select(file.path)}>
      <span title={file.kind} className={`w-4 shrink-0 font-mono text-xs ${file.kind === "conflicted" ? "text-red-400" : "text-muted"}`}>
        {CHANGE_MARKS[file.kind]}
      </span>
      <span className="truncate">{label}</span>
      {counted && (
        <span className="ml-auto pl-2">
          <LineCounts added={added} removed={removed} />
        </span>
      )}
    </button>
  );
}
