import { Search } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { fileIcon } from "../../lib/fileIcons";
import { fsSearchFiles } from "../../lib/tauri";
import { useOpenFile } from "../../lib/useOpenFile";
import { baseName } from "../../lib/paths";

/** Waits for a pause in typing before walking the folder. */
const TYPING_PAUSE_MS = 100;

export function FileSearch({ root, toolbar, children }: { root: string; toolbar?: ReactNode; children: ReactNode }) {
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {toolbar}
      <div className="mx-3 my-2 flex items-center gap-2 rounded-md border border-border bg-bg px-2 py-1 focus-within:border-accent">
        <Search size={14} aria-hidden className="shrink-0 text-muted" />
        <input
          type="search"
          aria-label="Search files"
          placeholder="Search files"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => event.key === "Escape" && setQuery("")}
        />
      </div>
      {searching && <Matches root={root} query={query} />}
      {/* Hidden rather than unmounted, so open folders stay open. */}
      <div hidden={searching} className="flex min-h-0 flex-1 flex-col">
        {children}
      </div>
    </div>
  );
}

function Matches({ root, query }: { root: string; query: string }) {
  const [paths, setPaths] = useState<string[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const { error, open } = useOpenFile();

  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      fsSearchFiles(root, query)
        .then((found) => {
          if (!current) return;
          setPaths(found);
          setFailure(null);
        })
        .catch((reason: unknown) => {
          if (current) setFailure(String(reason));
        });
    }, TYPING_PAUSE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [root, query]);

  const problem = failure ?? error;

  return (
    <div className="min-h-0 flex-1 overflow-auto px-2 pb-2">
      {problem && (
        <p role="alert" className="break-words px-1 text-xs text-red-400">
          {problem}
        </p>
      )}
      {!failure && paths?.length === 0 && <p className="px-1 text-xs text-muted">No matches</p>}
      <ul>
        {paths?.map((path) => (
          <Match key={path} path={path} onOpen={() => open(`${root}/${path}`)} />
        ))}
      </ul>
    </div>
  );
}

function Match({ path, onOpen }: { path: string; onOpen: () => void }) {
  const { Icon, color } = fileIcon(baseName(path));

  return (
    <li>
      <button type="button" title={path} className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-hover" onClick={onOpen}>
        <Icon size={14} aria-hidden className={`shrink-0 ${color}`} />
        <span className="truncate">{path}</span>
      </button>
    </li>
  );
}
