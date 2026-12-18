import { ChevronDown, ChevronRight, ChevronsDownUp, Folder as FolderIcon, FolderOpen, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { fileIcon } from "../../lib/fileIcons";
import { type FileNode, fsReadDir } from "../../lib/tauri";
import { useOpenInIde } from "../../lib/useOpenInIde";

interface TreeState {
  expanded: ReadonlySet<string>;
  /** Raised by a refresh so that every open folder is read again. */
  version: number;
  toggle: (path: string) => void;
  open: (path: string) => void;
}

const NOTE = "px-1 py-0.5 text-xs";

export function FileTree({ root }: { root: string }) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [version, setVersion] = useState(0);
  const { error, open } = useOpenInIde();

  const toggle = (path: string): void =>
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex justify-end gap-1 px-2">
        <button type="button" className="icon-button" aria-label="Refresh" title="Refresh" onClick={() => setVersion(version + 1)}>
          <RefreshCw size={14} aria-hidden />
        </button>
        <button type="button" className="icon-button" aria-label="Collapse all" title="Collapse all" onClick={() => setExpanded(new Set())}>
          <ChevronsDownUp size={14} aria-hidden />
        </button>
      </div>
      {error && (
        <p role="alert" className={`${NOTE} px-3 text-red-400`}>
          {error}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-auto px-2 pb-2">
        <Folder path={root} tree={{ expanded, version, toggle, open: (path) => void open(path) }} />
      </div>
    </div>
  );
}

function Folder({ path, tree }: { path: string; tree: TreeState }) {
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
  }, [path, tree.version]);

  if (error) {
    return (
      <p role="alert" className={`${NOTE} break-words text-red-400`}>
        {error}
      </p>
    );
  }
  if (!nodes) return null;
  if (nodes.length === 0) return <p className={`${NOTE} text-muted`}>Empty folder</p>;

  return (
    <ul>
      {nodes.map((node) => (
        <li key={node.path}>
          <Row node={node} tree={tree} />
          {node.isDir && tree.expanded.has(node.path) && (
            <div className="pl-3">
              <Folder path={node.path} tree={tree} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function Row({ node, tree }: { node: FileNode; tree: TreeState }) {
  const expanded = node.isDir && tree.expanded.has(node.path);
  const Chevron = expanded ? ChevronDown : ChevronRight;
  const Icon = node.isDir ? (expanded ? FolderOpen : FolderIcon) : fileIcon(node.name);

  return (
    <button
      type="button"
      className="flex w-full items-center gap-1 rounded-md px-1 py-0.5 text-left text-sm hover:bg-hover"
      aria-expanded={node.isDir ? expanded : undefined}
      onClick={() => (node.isDir ? tree.toggle(node.path) : tree.open(node.path))}
    >
      {node.isDir ? <Chevron size={12} aria-hidden className="shrink-0 text-muted" /> : <span className="w-3 shrink-0" />}
      <Icon size={14} aria-hidden className="shrink-0 text-muted" />
      <span className="truncate">{node.name}</span>
    </button>
  );
}
