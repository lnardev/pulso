import { Check, ChevronDown, GitBranch, Search } from "lucide-react";
import { useRef, useState } from "react";
import type { BranchList } from "../../../lib/tauri";
import { useBranches } from "../../../lib/useBranches";
import { useDismiss } from "../../../lib/useDismiss";
import { isBusy, useGitStore } from "../../../store/useGitStore";

interface Props {
  root: string;
  current: string;
}

type Choose = (branch: string, create: boolean) => void | Promise<void>;

const ROW = "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm hover:bg-hover disabled:opacity-50";

/** Whether the picker shows, and what choosing a branch does. */
function usePicker({ root, current }: Props) {
  const [asked, setAsked] = useState(false);
  const running = useGitStore((state) => isBusy(state, root));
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
    <div className="absolute left-0 top-full z-10 mt-1 w-72 max-w-[calc(100vw-1.5rem)] rounded-lg border border-border bg-surface shadow-lg">
      <BranchSearch query={query} onChange={setQuery} />
      {error && (
        <p role="alert" className="max-h-24 overflow-auto whitespace-pre-wrap break-words px-3 py-2 text-xs text-red-400">
          {error}
        </p>
      )}
      {!branches && !error && <p className="px-3 py-2 text-sm text-muted">Loading branches…</p>}
      <BranchOptions names={matches} current={current} disabled={running} onChoose={onChoose} />
      {isNew && (
        <div className="p-1">
          <button type="button" disabled={running} className={ROW} onClick={() => onChoose(query, true)}>
            <GitBranch size={14} className="shrink-0 text-muted" aria-hidden />
            <span className="truncate">Create branch {query}</span>
          </button>
        </div>
      )}
    </div>
  );
}

function BranchSearch({ query, onChange }: { query: string; onChange: (query: string) => void }) {
  return (
    <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
      <Search size={14} className="shrink-0 text-muted" aria-hidden />
      <input
        autoFocus
        type="text"
        aria-label="Search branches"
        placeholder="Search or create a branch"
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
        value={query}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function BranchOptions({ names, current, disabled, onChoose }: { names: string[]; current: string; disabled: boolean; onChoose: Choose }) {
  return (
    <ul role="listbox" aria-label="Branches" className="max-h-72 space-y-0.5 overflow-auto p-1">
      {names.map((name) => (
        <li key={name} role="presentation">
          <button
            type="button"
            role="option"
            aria-selected={name === current}
            disabled={disabled}
            className={`${ROW} ${name === current ? "bg-hover" : ""}`}
            onClick={() => onChoose(name, false)}
          >
            <GitBranch size={14} className="shrink-0 text-muted" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{name}</span>
            {name === current && <Check size={14} className="shrink-0 text-muted" aria-hidden />}
          </button>
        </li>
      ))}
    </ul>
  );
}
