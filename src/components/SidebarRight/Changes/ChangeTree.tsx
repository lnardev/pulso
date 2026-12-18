import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import type { Change, ChangeNode } from "../../../lib/changes";
import type { ChangeKind } from "../../../lib/tauri";
import { LineCounts } from "./LineCounts";

const MARKS: Record<ChangeKind, string> = { modified: "M", added: "A", deleted: "D", renamed: "R", untracked: "U", conflicted: "C" };
const ROW = "flex w-full items-center gap-1 rounded-md px-1 py-0.5 text-left text-sm hover:bg-hover";

interface Actions {
  closed: ReadonlySet<string>;
  toggle: (path: string) => void;
  select: (path: string) => void;
}

/** The changed files by folder. Folders start open. */
export function ChangeTree({ nodes, onSelect }: { nodes: ChangeNode[]; onSelect: (path: string) => void }) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());

  const toggle = (path: string): void =>
    setClosed((current) => {
      const next = new Set(current);
      if (!next.delete(path)) next.add(path);
      return next;
    });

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
              <div className="pl-3">
                <Level nodes={node.children} actions={actions} />
              </div>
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
      <span title={file.kind} className={`w-3 shrink-0 font-mono text-xs ${file.kind === "conflicted" ? "text-red-400" : "text-muted"}`}>
        {MARKS[file.kind]}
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
