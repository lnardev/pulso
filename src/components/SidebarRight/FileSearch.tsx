import { Search } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { fileIcon } from "../../lib/fileIcons";
import { fsSearchFiles } from "../../lib/tauri";
import { useOpenFile } from "../../lib/useOpenFile";
import { baseName } from "../../lib/paths";
import { useAppStore } from "../../store/useAppStore";

/** Waits for a pause in typing before walking the folder. */
const TYPING_PAUSE_MS = 100;

interface Props {
  root: string;
  /** The other folders of the workspace, searched too. */
  folders?: string[];
  toolbar?: ReactNode;
  /** Set when the tree has to be on view, which ends a search. */
  browsing?: boolean;
  children: ReactNode;
}

export function FileSearch({ root, folders = [], toolbar, browsing, children }: Props) {
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  const input = useRef<HTMLInputElement>(null);
  const wanted = useAppStore((state) => state.fileSearchWanted);

  useEffect(() => {
    if (browsing) setQuery("");
  }, [browsing]);

  useEffect(() => {
    if (!wanted) return;
    input.current?.focus();
    input.current?.select();
    useAppStore.getState().fileSearchFocused();
  }, [wanted]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mx-3 my-2 flex items-center gap-2 rounded-md border border-border bg-bg px-2 py-1 focus-within:border-accent">
        <Search size={14} aria-hidden className="shrink-0 text-muted" />
        <input
          ref={input}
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
      {toolbar}
      {searching && <Matches roots={[root, ...folders]} query={query} />}
      {/* Hidden rather than unmounted, so open folders stay open. */}
      <div hidden={searching} className="flex min-h-0 flex-1 flex-col">
        {children}
      </div>
    </div>
  );
}

/** What one folder answered. */
interface Found {
  folder: string;
  paths: string[];
  failure: string | null;
}

const searchIn = (folder: string, query: string): Promise<Found> =>
  fsSearchFiles(folder, query)
    .then((paths) => ({ folder, paths, failure: null }))
    .catch((reason: unknown) => ({ folder, paths: [], failure: String(reason) }));

/** The matches of each folder, after a pause in typing; `null` until the first answer. */
function useMatches(roots: string[], query: string): Found[] | null {
  const [found, setFound] = useState<Found[] | null>(null);
  // The list is a new one on every render, so its contents are what starts a search.
  const searched = roots.join("\n");

  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      void Promise.all(searched.split("\n").map((folder) => searchIn(folder, query))).then((answers) => {
        if (current) setFound(answers);
      });
    }, TYPING_PAUSE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [searched, query]);

  return found;
}

function Matches({ roots, query }: { roots: string[]; query: string }) {
  const found = useMatches(roots, query);
  const { error, open } = useOpenFile();
  const problems = [...(found?.flatMap(({ failure }) => failure ?? []) ?? []), ...(error ? [error] : [])];
  const empty = found?.every(({ paths, failure }) => failure === null && paths.length === 0);

  return (
    <div className="min-h-0 flex-1 overflow-auto px-2 pb-2">
      {problems.map((problem) => (
        <p key={problem} role="alert" className="break-words px-1 text-xs text-red-400">
          {problem}
        </p>
      ))}
      {empty && <p className="px-1 text-xs text-muted">No matches</p>}
      {found?.map(({ folder, paths }) => (
        <section key={folder}>
          {roots.length > 1 && paths.length > 0 && (
            <h3 title={folder} className="truncate px-2 pb-0.5 pt-2 text-xs font-medium text-muted">
              {baseName(folder)}
            </h3>
          )}
          <ul>
            {paths.map((path) => (
              <Match key={path} path={path} onOpen={() => open(`${folder}/${path}`)} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Match({ path, onOpen }: { path: string; onOpen: () => void }) {
  const { Icon, color } = fileIcon(baseName(path));

  return (
    <li>
      <button type="button" title={path} className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left tree-text hover:bg-hover" onClick={onOpen}>
        <Icon size={14} aria-hidden className={`shrink-0 ${color}`} />
        <span className="truncate">{path}</span>
      </button>
    </li>
  );
}
