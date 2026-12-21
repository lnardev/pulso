import { Check, ChevronDown, GitBranch, GitBranchPlus, Search } from "lucide-react";
import { useRef, useState } from "react";
import type { BranchList } from "../../../lib/tauri";
import { useBranches } from "../../../lib/useBranches";
import { useDismiss } from "../../../lib/useDismiss";
import { isBusy, useGitStore } from "../../../store/useGitStore";
import { BUTTON, Modal } from "../../TerminalPane/Modal";

interface Props {
  root: string;
  current: string;
  /** How many files have changes not yet committed. */
  changes: number;
}

type Choose = (branch: string, create: boolean) => void | Promise<void>;

const ROW = "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm hover:bg-hover disabled:opacity-50";

/** Whether the picker shows, and what choosing a branch does. */
function usePicker({ root, current, changes }: Props) {
  const [asked, setAsked] = useState(false);
  // The branch waiting for the answer to whether the changes go with it.
  const [pending, setPending] = useState<string | null>(null);
  const running = useGitStore((state) => isBusy(state, root));
  const error = useGitStore((state) => state.switches[root]?.error ?? null);
  // A failure shows itself, even if the picker was closed while git was working.
  const open = asked || error !== null;

  const close = (): void => {
    setAsked(false);
    useGitStore.getState().dismissSwitchError(root);
  };

  const switchTo = async (branch: string, create: boolean, leave: boolean): Promise<void> => {
    await useGitStore.getState().switchBranch(root, branch, create, leave);
    if (!useGitStore.getState().switches[root]?.error) setAsked(false);
  };

  // Creating a branch starts from the same work, so only switching to another one asks.
  const choose: Choose = async (branch, create) => {
    if (!create && branch === current) return close();
    if (!create && changes > 0) return setPending(branch);
    await switchTo(branch, create, false);
  };

  const confirm = async (leave: boolean): Promise<void> => {
    if (pending === null) return;
    setPending(null);
    await switchTo(pending, false, leave);
  };

  return { open, running, error, close, choose, pending, confirm, cancel: () => setPending(null), toggle: () => (open ? close() : setAsked(true)) };
}

/** Warns that the uncommitted changes go along to the other branch. */
function BringChanges({ branch, from, changes, onConfirm, onCancel }: { branch: string; from: string; changes: number; onConfirm: (leave: boolean) => void; onCancel: () => void }) {
  return (
    <Modal title={`Switch to ${branch}?`} onClose={onCancel}>
      <p className="text-sm text-muted">
        You have {changes} changed {changes === 1 ? "file" : "files"} that have not been committed. Bring them with you to <span className="font-mono text-fg">{branch}</span>, where a commit would include them, or leave them on <span className="font-mono text-fg">{from}</span> and find them here when you come back.
      </p>
      <div className="flex justify-end gap-2">
        <button type="button" className={BUTTON} onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className={BUTTON} onClick={() => onConfirm(true)}>
          Leave my changes
        </button>
        <button type="button" autoFocus className="rounded-md bg-accent px-3 py-1.5 text-sm text-white" onClick={() => onConfirm(false)}>
          Bring my changes
        </button>
      </div>
    </Modal>
  );
}

/** Asks for the name of a branch that starts from the current one. */
function NewBranch({ from, onCreate, onCancel }: { from: string; onCreate: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const wanted = name.trim();
  return (
    <Modal title="New branch" onClose={onCancel}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (wanted) onCreate(wanted);
        }}
      >
        <p className="text-sm text-muted">
          It starts from <span className="font-mono text-fg">{from}</span>, and your uncommitted changes go with it.
        </p>
        <input
          autoFocus
          type="text"
          aria-label="Branch name"
          placeholder="feature/my-change"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          className="rounded-md border border-border bg-transparent px-3 py-1.5 font-mono text-sm outline-none placeholder:text-muted"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <div className="flex justify-end gap-2">
          <button type="button" className={BUTTON} onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" disabled={!wanted} className="rounded-md bg-accent px-3 py-1.5 text-sm text-white disabled:opacity-50">
            Create branch
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function BranchPicker({ root, current, changes }: Props) {
  const { open, running, error, close, choose, pending, confirm, cancel, toggle } = usePicker({ root, current, changes });
  const wrapper = useRef<HTMLDivElement>(null);
  // The question is outside the picker, so a click on it must not close the picker.
  useDismiss(wrapper, open && pending === null, close);
  const [naming, setNaming] = useState(false);

  const create = (name: string): void => {
    setNaming(false);
    void choose(name, true);
  };

  return (
    <div ref={wrapper} className="relative flex min-w-0 items-center gap-1">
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
      <button
        type="button"
        className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-border px-2 py-0.5 text-xs hover:bg-hover disabled:opacity-50"
        disabled={running}
        onClick={() => {
          close();
          setNaming(true);
        }}
      >
        <GitBranchPlus size={14} aria-hidden />
        New branch
      </button>
      {open && <BranchMenu root={root} current={current} changes={changes} running={running} switchError={error} onChoose={choose} />}
      {naming && <NewBranch from={current} onCreate={create} onCancel={() => setNaming(false)} />}
      {pending !== null && <BringChanges branch={pending} from={current} changes={changes} onConfirm={(leave) => void confirm(leave)} onCancel={cancel} />}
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
