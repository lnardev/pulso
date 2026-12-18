import { CornerDownLeft, Folder as FolderIcon, FolderOpen, Search } from "lucide-react";
import { type KeyboardEvent, useEffect, useState } from "react";
import { isMacOs } from "../../../lib/platform";
import { type Folder, pickDirectory, projectFolders } from "../../../lib/tauri";
import { BUTTON, INPUT, type Opener, TabForm } from "./parts";

/** The folders matching `query`; `null` until the answer to this query arrives. */
function useFolders(query: string, roots: string[]): { folders: Folder[] | null; error: string | null } {
  const [answer, setAnswer] = useState<{ query: string; folders: Folder[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    projectFolders(query, roots)
      .then((folders) => current && setAnswer({ query, folders }))
      .catch((failure: unknown) => current && setError(String(failure)));
    return () => {
      current = false;
    };
  }, [query, roots]);

  return { folders: answer?.query === query ? answer.folders : null, error };
}

interface ResultsProps {
  folders: Folder[];
  selected: number;
  onSelect: (index: number) => void;
  onOpen: (path: string) => void;
}

function Results({ folders, selected, onSelect, onOpen }: ResultsProps) {
  return (
    <ul role="listbox" aria-label="Folders" className="min-h-0 flex-1 overflow-y-auto">
      {folders.map((folder, index) => (
        <li key={folder.path} role="presentation">
          <button
            type="button"
            role="option"
            aria-selected={index === selected}
            ref={(element) => {
              if (index === selected) element?.scrollIntoView?.({ block: "nearest" });
            }}
            className={`flex w-full items-center gap-3 rounded-lg px-4 py-2 text-left ${index === selected ? "bg-hover" : ""}`}
            // The search keeps the focus, so Enter and the arrows go on working.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onSelect(index)}
            onDoubleClick={() => onOpen(folder.path)}
          >
            <FolderIcon size={16} aria-hidden className="shrink-0 text-muted" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{folder.name}</span>
              <span className="block truncate text-xs text-muted">{folder.label}</span>
            </span>
            {index === selected && <CornerDownLeft size={14} aria-hidden className="shrink-0 text-muted" />}
          </button>
        </li>
      ))}
    </ul>
  );
}

const HINTS = (
  <>
    <span>↑↓ Move</span>
    <span>{isMacOs ? "⌘" : "Ctrl "}1–3 Switch</span>
  </>
);

interface SearchProps {
  query: string;
  busy: boolean;
  onQuery: (query: string) => void;
  onKey: (event: KeyboardEvent) => void;
  onBrowse: () => void;
}

function SearchBar({ query, busy, onQuery, onKey, onBrowse }: SearchProps) {
  return (
    <div className="flex gap-2">
      <label className="relative min-w-0 flex-1">
        <Search size={14} aria-hidden className="absolute left-3 top-3 text-muted" />
        <input
          autoFocus
          type="text"
          aria-label="Search folders or enter a path"
          placeholder="Search folders or enter a path"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          className={`${INPUT} pl-9`}
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          onKeyDown={onKey}
        />
      </label>
      <button type="button" disabled={busy} className={`${BUTTON} flex items-center gap-2`} onClick={onBrowse}>
        <FolderOpen size={14} aria-hidden />
        Browse
      </button>
    </div>
  );
}

export function ExistingTab({ roots, opener }: { roots: string[]; opener: Opener }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const { folders, error: listError } = useFolders(query, roots);
  const { busy, error, open } = opener;
  const selected = folders?.[index];
  const openPath = (path: string): void => void open(async () => path);

  const search = (next: string): void => {
    setQuery(next);
    setIndex(0);
  };
  const move = (event: KeyboardEvent): void => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step || !folders?.length) return;
    event.preventDefault();
    setIndex(Math.min(Math.max(index + step, 0), folders.length - 1));
  };

  return (
    <TabForm action="Open project" disabled={busy || !selected} error={error ?? listError} hints={HINTS} onSubmit={() => selected && openPath(selected.path)}>
      <SearchBar query={query} busy={busy} onQuery={search} onKey={move} onBrowse={() => void open(pickDirectory)} />
      {folders?.length === 0 && <p className="text-sm text-muted">No folders found</p>}
      {folders && <Results folders={folders} selected={index} onSelect={setIndex} onOpen={openPath} />}
    </TabForm>
  );
}
