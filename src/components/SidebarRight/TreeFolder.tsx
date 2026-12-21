import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { fileIcon } from "../../lib/fileIcons";
import { NameField } from "../NameField";
import { Indent } from "./Indent";
import { type FileNode, fsReadDir } from "../../lib/tauri";

export interface TreeState {
  expanded: ReadonlySet<string>;
  /** Raised by a refresh so that every open folder is read again. */
  version: number;
  showHidden: boolean;
  /** The file that is open in front, to mark it in the tree. */
  shown: string | null;
  toggle: (path: string) => void;
  open: (path: string) => void;
  /** A right click on an entry, at the pointer. */
  menu: (node: FileNode, x: number, y: number) => void;
  /** The path of the entry whose name is being written. */
  renaming: string | null;
  /** `name` is `null` when nothing is to change. */
  endRename: (node: FileNode, name: string | null) => void;
}

/** The middle of the arrow of a folder: the padding of its row, then half the arrow. */
const ARROW = 16 + 7;

export const NOTE = "px-2 py-0.5 text-xs";

function useEntries(path: string, version: number) {
  const [nodes, setNodes] = useState<FileNode[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    fsReadDir(path)
      .then((found) => {
        if (!current) return;
        setNodes(found);
        setError(null);
      })
      .catch((failure: unknown) => {
        if (current) setError(String(failure));
      });
    return () => {
      current = false;
    };
  }, [path, version]);

  return { nodes, error };
}

export function TreeFolder({ path, tree }: { path: string; tree: TreeState }) {
  const { nodes, error } = useEntries(path, tree.version);

  if (error) {
    return (
      <p role="alert" className={`${NOTE} break-words text-red-400`}>
        {error}
      </p>
    );
  }
  if (!nodes) return null;
  const shown = tree.showHidden ? nodes : nodes.filter((node) => !node.name.startsWith("."));
  if (shown.length === 0) return <p className={`${NOTE} text-muted`}>{nodes.length === 0 ? "Empty folder" : "Only hidden files"}</p>;

  return (
    <ul>
      {shown.map((node) => (
        <li key={node.path}>
          <Row node={node} tree={tree} />
          {node.isDir && tree.expanded.has(node.path) && (
            <Indent arrow={ARROW}>
              <TreeFolder path={node.path} tree={tree} />
            </Indent>
          )}
        </li>
      ))}
    </ul>
  );
}

/** A folder shows only its arrow; a file, the icon of its kind in the same place. */
function Row({ node, tree }: { node: FileNode; tree: TreeState }) {
  const expanded = node.isDir && tree.expanded.has(node.path);
  const Chevron = expanded ? ChevronDown : ChevronRight;
  const { Icon, color } = fileIcon(node.name);

  if (tree.renaming === node.path) {
    return (
      <div className="flex h-8 items-center px-3">
        <NameField initial={node.name} label={`Rename ${node.name}`} onDone={(name) => tree.endRename(node, name)} />
      </div>
    );
  }

  return (
    <button
      type="button"
      className={`flex w-full items-center gap-2.5 px-4 py-1.5 text-left text-sm hover:bg-hover ${tree.shown === node.path ? "bg-hover" : ""}`}
      aria-current={tree.shown === node.path ? "true" : undefined}
      aria-expanded={node.isDir ? expanded : undefined}
      onClick={() => (node.isDir ? tree.toggle(node.path) : tree.open(node.path))}
      onContextMenu={(event) => {
        event.preventDefault();
        tree.menu(node, event.clientX, event.clientY);
      }}
    >
      {node.isDir ? <Chevron size={14} aria-hidden className="shrink-0 text-muted" /> : <Icon size={14} aria-hidden className={`shrink-0 ${color}`} />}
      <span className="truncate">{node.name}</span>
    </button>
  );
}
