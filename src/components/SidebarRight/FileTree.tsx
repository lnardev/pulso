import { useState } from "react";
import { useOpenFile } from "../../lib/useOpenFile";
import { useAppStore } from "../../store/useAppStore";
import { FileSearch } from "./FileSearch";
import { FileToolbar } from "./FileToolbar";
import { NOTE, TreeFolder } from "./TreeFolder";

const parentOf = (path: string): string => path.slice(0, path.lastIndexOf("/"));

/** The open folders, and the one that a new file or folder goes into. */
function useFolders(root: string) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [target, setTarget] = useState(root);

  const toggle = (path: string): void => {
    const next = new Set(expanded);
    const closing = next.delete(path);
    if (!closing) next.add(path);
    setExpanded(next);
    setTarget(closing ? parentOf(path) : path);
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
  const showHidden = useAppStore((state) => state.showHidden);
  const diskVersion = useAppStore((state) => state.diskVersion);
  const shown = useAppStore((state) => state.shownFile);
  const { error, open } = useOpenFile();
  const openFile = (path: string): void => {
    setTarget(parentOf(path));
    open(path);
  };
  const header = (
    <>
      <FileToolbar folder={target} onRefresh={() => setVersion((current) => current + 1)} onCollapse={collapse} />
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
        <TreeFolder path={root} tree={{ expanded, version: version + diskVersion, showHidden, shown, toggle, open: openFile }} />
      </div>
    </FileSearch>
  );
}
