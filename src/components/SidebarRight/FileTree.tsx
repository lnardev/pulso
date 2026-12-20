import { useState } from "react";
import { useContextMenu } from "../../lib/useContextMenu";
import { useOpenFile } from "../../lib/useOpenFile";
import { type FileNode, fsRename } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";
import { EntryMenu } from "./EntryMenu";
import { FileSearch } from "./FileSearch";
import { FileToolbar } from "./FileToolbar";
import type { EntryKind } from "./NewEntry";
import { NOTE, TreeFolder } from "./TreeFolder";
import { parentPath } from "../../lib/paths";

/** The open folders, and the one that a new file or folder goes into. */
function useFolders(root: string) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [target, setTarget] = useState(root);

  const toggle = (path: string): void => {
    const next = new Set(expanded);
    const closing = next.delete(path);
    if (!closing) next.add(path);
    setExpanded(next);
    setTarget(closing ? parentPath(path) : path);
  };
  const collapse = (): void => {
    setExpanded(new Set());
    setTarget(root);
  };

  return { expanded, target, setTarget, toggle, collapse };
}

export function FileTree({ root }: { root: string }) {
  const { expanded, target, setTarget, toggle, collapse } = useFolders(root);
  const [version, setVersion] = useState(0);
  const [creating, setCreating] = useState<EntryKind | null>(null);
  const entryMenu = useContextMenu();
  const [entry, setEntry] = useState<FileNode | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const showHidden = useAppStore((state) => state.showHidden);
  const diskVersion = useAppStore((state) => state.diskVersion);
  const shown = useAppStore((state) => state.shownFile);
  const { error, open } = useOpenFile();
  const openFile = (path: string): void => {
    setTarget(parentPath(path));
    open(path);
  };
  const showMenu = (node: FileNode, x: number, y: number): void => {
    setEntry(node);
    entryMenu.open(node.path, x, y);
  };
  const endRename = (node: FileNode, name: string | null): void => {
    setRenaming(null);
    if (!name || name === node.name) return;
    fsRename(root, node.path, name)
      .then(() => setVersion((current) => current + 1))
      .catch((failure: unknown) => useAppStore.getState().setNotice(`Could not rename ${node.name}. ${String(failure)}`));
  };
  const header = (
    <>
      <FileToolbar folder={target} creating={creating} onCreating={setCreating} onRefresh={() => setVersion((current) => current + 1)} onCollapse={collapse} />
      {error && (
        <p role="alert" className={`${NOTE} px-3 text-red-400`}>
          {error}
        </p>
      )}
    </>
  );

  return (
    <FileSearch root={root} toolbar={header}>
      <div className="min-h-0 flex-1 overflow-auto px-2 pb-2">
        <TreeFolder path={root} tree={{ expanded, version: version + diskVersion, showHidden, shown, toggle, open: openFile, menu: showMenu, renaming, endRename }} />
      </div>
      {entryMenu.menu && entry && (
        <EntryMenu
          entry={entry}
          root={root}
          at={entryMenu.menu}
          onNew={(kind, folder) => {
            setTarget(folder);
            setCreating(kind);
          }}
          onRename={() => setRenaming(entry.path)}
          onChanged={() => setVersion((current) => current + 1)}
          onClose={entryMenu.close}
        />
      )}
    </FileSearch>
  );
}
