import { ChevronDown, GitBranch } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { type BranchList, gitBranches } from "../../../lib/tauri";
import { useGitStore } from "../../../store/useGitStore";

interface Props {
  root: string;
  current: string;
}

type Choose = (branch: string, create: boolean) => void | Promise<void>;

const ROW = "w-full truncate rounded-md px-2 py-1 text-left text-xs hover:bg-hover disabled:opacity-50";

/** Whether the picker shows, and what choosing a branch does. */
function usePicker({ root, current }: Props) {
  const [asked, setAsked] = useState(false);
  const running = useGitStore((state) => state.switches[root]?.running ?? false);
  const error = useGitStore((state) => state.switches[root]?.error ?? null);
  // A failure shows itself, even if the picker was closed while git was working.
  const open = asked || error !== null;

  const close = (): void => {
    setAsked(false);
    useGitStore.getState().dismissSwitchError(root);
  };

  const choose: Choose = async (branch, create) => {
    if (!create && branch === current) return close();
    await useGitStore.getState().switchBranch(root, branch, create);
    if (!useGitStore.getState().switches[root]?.error) setAsked(false);
  };

  return { open, running, error, close, choose, toggle: () => (open ? close() : setAsked(true)) };
}

export function BranchPicker({ root, current }: Props) {
  const { open, running, error, close, choose, toggle } = usePicker({ root, current });
  const wrapper = useRef<HTMLDivElement>(null);
  useDismiss(wrapper, open, close);

  return (
    <div ref={wrapper} className="relative min-w-0">
      <button
        type="button"
        aria-label={`Branch ${current}`}
        aria-expanded={open}
        className="flex max-w-full items-center gap-1 rounded-md px-1 py-0.5 font-mono hover:bg-hover"
        onClick={toggle}
      >
        <GitBranch size={12} aria-hidden />
        <span className="truncate">{current}</span>
        <ChevronDown size={12} aria-hidden />
      </button>
      {open && <BranchMenu root={root} current={current} running={running} switchError={error} onChoose={choose} />}
    </div>
  );
}

/** Closes on Escape or a click outside, wherever the focus is. */
function useDismiss(wrapper: RefObject<HTMLDivElement | null>, open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    // Not on blur: WebKit does not focus a clicked button, so blur would close before the click.
    const onPointer = (event: PointerEvent): void => {
      if (!wrapper.current?.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  });
}

function useBranches(root: string): { branches: BranchList | null; error: string | null } {
  const [branches, setBranches] = useState<BranchList | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    gitBranches(root)
      .then(setBranches)
      .catch((failure: unknown) => setError(String(failure)));
  }, [root]);

  return { branches, error };
}

/** The current branch first, then the other local ones, then the remote ones. */
function ordered(branches: BranchList, current: string): string[] {
  const first = branches.local.filter((name) => name === current);
  return [...first, ...branches.local.filter((name) => name !== current), ...branches.remote];
}

/** A remote branch also answers to its name without the remote. */
const isNamed = (branch: string, name: string): boolean => branch === name || branch.slice(branch.indexOf("/") + 1) === name;

interface MenuProps extends Props {
  running: boolean;
  switchError: string | null;
  onChoose: Choose;
}

function BranchMenu({ root, current, running, switchError, onChoose }: MenuProps) {
  const [query, setQuery] = useState("");
  const { branches, error: listError } = useBranches(root);
  const error = switchError ?? listError;
  const all = branches ? ordered(branches, current) : [];
  const matches = all.filter((name) => name.toLowerCase().includes(query.toLowerCase()));
  const isNew = branches !== null && query !== "" && !branches.local.includes(query) && !branches.remote.some((name) => isNamed(name, query));

  return (
    <div className="absolute left-0 top-full z-10 mt-1 w-64 rounded-md border border-border bg-surface p-1 shadow-lg">
      <BranchSearch query={query} onChange={setQuery} />
      {error && (
        <p role="alert" className="max-h-24 overflow-auto whitespace-pre-wrap break-words px-2 py-1 text-xs text-red-400">
          {error}
        </p>
      )}
      {!branches && !error && <p className="px-2 py-1 text-xs text-muted">Loading branches…</p>}
      <BranchOptions names={matches} current={current} disabled={running} onChoose={onChoose} />
      {isNew && (
        <button type="button" disabled={running} className={ROW} onClick={() => onChoose(query, true)}>
          Create branch {query}
        </button>
      )}
    </div>
  );
}

function BranchSearch({ query, onChange }: { query: string; onChange: (query: string) => void }) {
  return (
    <input
      autoFocus
      type="text"
      aria-label="Search branches"
      placeholder="Search or create a branch"
      spellCheck={false}
      autoCapitalize="off"
      autoCorrect="off"
      className="w-full rounded-md border border-border bg-bg px-2 py-1 text-xs"
      value={query}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function BranchOptions({ names, current, disabled, onChoose }: { names: string[]; current: string; disabled: boolean; onChoose: Choose }) {
  return (
    <ul role="listbox" aria-label="Branches" className="mt-1 max-h-64 overflow-auto">
      {names.map((name) => (
        <li key={name} role="presentation">
          <button
            type="button"
            role="option"
            aria-selected={name === current}
            disabled={disabled}
            className={`${ROW} font-mono ${name === current ? "text-accent" : ""}`}
            onClick={() => onChoose(name, false)}
          >
            {name}
          </button>
        </li>
      ))}
    </ul>
  );
}
