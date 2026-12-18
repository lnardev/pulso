import { type ReactNode, useEffect, useState } from "react";
import { fsSearchFiles } from "../../lib/tauri";
import { useOpenInIde } from "../../lib/useOpenInIde";

/** Waits for a pause in typing before walking the folder. */
const TYPING_PAUSE_MS = 100;

export function FileSearch({ root, children }: { root: string; children: ReactNode }) {
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <input
        type="search"
        aria-label="Search files"
        placeholder="Search files"
        spellCheck={false}
        className="mx-3 my-2 rounded-md border border-border bg-bg px-2 py-1 text-sm"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => event.key === "Escape" && setQuery("")}
      />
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
  const { error, open } = useOpenInIde();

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
          <li key={path}>
            <button type="button" title={path} className="w-full truncate rounded-md px-1 py-0.5 text-left text-sm hover:bg-hover" onClick={() => void open(`${root}/${path}`)}>
              {path}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
