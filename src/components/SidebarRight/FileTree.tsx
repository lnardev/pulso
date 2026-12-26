import { useMemo, useState } from "react";
import { type TreeMark, treeMarks } from "../../lib/changes";
import { useContextMenu } from "../../lib/useContextMenu";
import { useOpenFile } from "../../lib/useOpenFile";
import { type FileNode, fsRename, pickDirectory } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";
import { useGitStore } from "../../store/useGitStore";
import type { RepoStatuses } from "./RepoPicker";
import { ChevronDown, ChevronRight, Folder, FolderOpen, X } from "lucide-react";
import { ContextMenu, MenuItem } from "../ContextMenu";
import { EntryMenu } from "./EntryMenu";
import { FileSearch } from "./FileSearch";
import { FileToolbar } from "./FileToolbar";
import { type EntryKind, NewEntry } from "./NewEntry";
import { NOTE, TreeFolder } from "./TreeFolder";
import { baseName, parentPath, relativePath } from "../../lib/paths";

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
  /** Opens a folder, so that what goes into it can be seen. */
  const reveal = (path: string): void => {
    if (path !== root) setExpanded((current) => new Set(current).add(path));
    setTarget(path);
  };
  const collapse = (): void => {
    setExpanded(new Set());
    setTarget(root);
  };

  return { expanded, target, setTarget, toggle, reveal, collapse };
}

const NO_MARKS: ReadonlyMap<string, TreeMark> = new Map();
const NO_STATUSES: RepoStatuses = {};

/** What git says of the files of each folder: from the Git store for the one it holds, else from `statuses`. */
function useMarks(folders: readonly string[], statuses: RepoStatuses): ReadonlyMap<string, ReadonlyMap<string, TreeMark>> {
  const cwd = useGitStore((state) => state.cwd);
  const current = useGitStore((state) => state.status);
  const key = folders.join("\0");
  return useMemo(
    () =>
      new Map(
        key.split("\0").map((folder) => {
          const status = folder === cwd ? current : statuses[folder];
          return [folder, status ? treeMarks(status.files, status.prefix) : NO_MARKS];
        }),
      ),
    [key, cwd, current, statuses],
  );
}

interface Props {
  /** The workspace's own folder. */
  root: string;
  /** The others shown beside it, each under its own name. */
  folders: string[];
  workspaceId: string;
  /** The status of each folder, when there are several. */
  statuses?: RepoStatuses;
}

/** The name of one of several folders; it folds the folder, and a right click offers to stop showing it. */
function FolderTitle({ folder, open, onToggle, onMenu }: { folder: string; open: boolean; onToggle: () => void; onMenu?: (x: number, y: number) => void }) {
  const Chevron = open ? ChevronDown : ChevronRight;
  const Icon = open ? FolderOpen : Folder;
  return (
    <h3
      title={folder}
      className="tree-text font-medium text-muted"
      onContextMenu={
        onMenu &&
        ((event) => {
          event.preventDefault();
          onMenu(event.clientX, event.clientY);
        })
      }
    >
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex w-full items-center gap-1.5 truncate px-3 pb-1.5 pt-3.5 text-left hover:text-fg">
        <Chevron size={16} aria-hidden className="shrink-0" />
        <Icon size={16} aria-hidden className="shrink-0 text-accent" />
        <span className="truncate">{baseName(folder)}</span>
      </button>
    </h3>
  );
}

export function FileTree({ root, folders, workspaceId, statuses = NO_STATUSES }: Props) {
  const { expanded, target, setTarget, toggle, reveal, collapse } = useFolders(root);
  const [version, setVersion] = useState(0);
  const [creating, setCreating] = useState<{ kind: EntryKind; folder: string } | null>(null);
  const entryMenu = useContextMenu();
  const [entry, setEntry] = useState<FileNode | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<{ folder: string; x: number; y: number } | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const roots = [root, ...folders];
  /** The folder an entry belongs to, which is what it may not leave. */
  const rootOf = (path: string): string => roots.find((folder) => relativePath(folder, path) !== path) ?? root;
  const showHidden = useAppStore((state) => state.showHidden);
  const diskVersion = useAppStore((state) => state.diskVersion);
  const shown = useAppStore((state) => state.shownFile);
  const { error, open } = useOpenFile();
  const marks = useMarks(roots, statuses);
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
    fsRename(rootOf(node.path), node.path, name)
      .then(() => setVersion((current) => current + 1))
      .catch((failure: unknown) => useAppStore.getState().setNotice(`Could not rename ${node.name}. ${String(failure)}`));
  };
  const addFolder = (): void => {
    pickDirectory("Add folder")
      .then((picked) => picked && useAppStore.getState().addFolder(workspaceId, picked))
      .catch((failure: unknown) => useAppStore.getState().setNotice(`Could not add the folder. ${String(failure)}`));
  };
  const toggleFolded = (folder: string): void => {
    const next = new Set(folded);
    if (!next.delete(folder)) next.add(folder);
    setFolded(next);
  };
  const startNew = (kind: EntryKind, folder: string): void => {
    reveal(folder);
    setFolded((current) => new Set([...current].filter((entry) => entry !== rootOf(folder))));
    setCreating({ kind, folder });
  };
  // Only the field that answers is closed: another may have been opened meanwhile.
  const endNew = (): void => setCreating((current) => (current === creating ? null : current));
  const field = creating && (
    <NewEntry
      key={`${creating.kind} ${creating.folder}`}
      kind={creating.kind}
      folder={creating.folder}
      onCancel={endNew}
      onCreated={(path) => {
        endNew();
        setVersion((current) => current + 1);
        if (creating.kind === "file") openFile(path);
      }}
    />
  );
  const header = (
    <>
      <FileToolbar onCreate={(kind) => startNew(kind, target)} onAddFolder={addFolder} onRefresh={() => setVersion((current) => current + 1)} onCollapse={collapse} />
      {error && (
        <p role="alert" className={`${NOTE} px-3 text-red-400`}>
          {error}
        </p>
      )}
    </>
  );

  return (
    <FileSearch root={root} folders={folders} toolbar={header} browsing={creating !== null}>
      <div className="min-h-0 flex-1 overflow-auto pb-2">
        {roots.map((folder) => (
          <section key={folder} aria-label={baseName(folder)}>
            {folders.length > 0 && (
              <FolderTitle folder={folder} open={!folded.has(folder)} onToggle={() => toggleFolded(folder)} onMenu={folder === root ? undefined : (x, y) => setLeaving({ folder, x, y })} />
            )}
            {!folded.has(folder) && <TreeFolder path={folder} tree={{ expanded, version: version + diskVersion, showHidden, shown, root: folder, marks: marks.get(folder) ?? NO_MARKS, toggle, open: openFile, menu: showMenu, renaming, endRename, creating: creating && { ...creating, field } }} />}
          </section>
        ))}
      </div>
      {leaving && (
        <ContextMenu label="Folder actions" at={leaving} onClose={() => setLeaving(null)}>
          <MenuItem
            icon={X}
            label="Remove folder"
            onPick={() => {
              useAppStore.getState().removeFolder(workspaceId, leaving.folder);
              setLeaving(null);
            }}
          />
        </ContextMenu>
      )}
      {entryMenu.menu && entry && (
        <EntryMenu
          entry={entry}
          root={rootOf(entry.path)}
          at={entryMenu.menu}
          onNew={startNew}
          onRename={() => setRenaming(entry.path)}
          onChanged={() => setVersion((current) => current + 1)}
          onClose={entryMenu.close}
        />
      )}
    </FileSearch>
  );
}
