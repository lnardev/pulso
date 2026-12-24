import { Check, ChevronDown, GitBranch, GitBranchPlus, Search, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { since } from "../../../lib/changes";
import type { BranchList } from "../../../lib/tauri";
import { useBranches } from "../../../lib/useBranches";
import { useDismiss } from "../../../lib/useDismiss";
import { isBusy, useGitStore } from "../../../store/useGitStore";
import { BUTTON, Modal } from "../../TerminalPane/Modal";
import { DeleteBranch } from "./DeleteBranch";

interface Props {
  root: string;
  current: string;
  /** How many files have changes not yet committed. */
  changes: number;
  /** Leaves room for what sits before it: the new branch button shows only its icon where the row is narrow. */
  compact?: boolean;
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

export function BranchPicker({ root, current, changes, compact = false }: Props) {
  const { open, running, error, close, choose, pending, confirm, cancel, toggle } = usePicker({ root, current, changes });
  const wrapper = useRef<HTMLDivElement>(null);
  // The branch being asked about, and how many are gone, which reads the list again.
  const [doomed, setDoomed] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(0);
  // A question is outside the picker, so a click on it must not close the picker.
  useDismiss(wrapper, open && pending === null && doomed === null, close);
  const [naming, setNaming] = useState(false);

  const create = (name: string): void => {
    setNaming(false);
    void choose(name, true);
  };

  return (
    <div ref={wrapper} className="flex min-w-0 items-center gap-1">
      <button
        type="button"
        aria-label={`Branch ${current}`}
        aria-expanded={open}
        className="flex min-w-0 max-w-full items-center gap-1 rounded-md px-1 py-0.5 font-mono text-xs hover:bg-hover"
        onClick={toggle}
      >
        <GitBranch size={12} aria-hidden className="shrink-0" />
        <span className="truncate">{current}</span>
        <ChevronDown size={12} aria-hidden className="shrink-0" />
      </button>
      <button
        type="button"
        className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs hover:bg-hover disabled:opacity-50 ${compact ? "border-transparent @[25rem]:border-border" : "border-border"}`}
        aria-label="New branch"
        title="New branch"
        disabled={running}
        onClick={() => {
          close();
          setNaming(true);
        }}
      >
        <GitBranchPlus size={14} aria-hidden />
        <span className={compact ? "hidden @[25rem]:inline" : undefined}>New branch</span>
      </button>
      {/* Below the header only, cut off where the view ends. */}
      {open && <div aria-hidden data-backdrop onClick={close} className="absolute inset-x-0 top-full z-[9] h-screen bg-black/50" />}
      {open && <BranchMenu key={deleted} root={root} current={current} changes={changes} running={running} switchError={error} onChoose={choose} onDelete={setDoomed} />}
      {doomed !== null && (
        <DeleteBranch
          root={root}
          branch={doomed}
          current={current}
          onClose={() => setDoomed(null)}
          onDeleted={() => {
            setDoomed(null);
            setDeleted(deleted + 1);
          }}
        />
      )}
      {naming && <NewBranch from={current} onCreate={create} onCancel={() => setNaming(false)} />}
      {pending !== null && <BringChanges branch={pending} from={current} changes={changes} onConfirm={(leave) => void confirm(leave)} onCancel={cancel} />}
    </div>
  );
}

/** A remote branch also answers to its name without the remote. */
const isNamed = (branch: string, name: string): boolean => branch === name || branch.slice(branch.indexOf("/") + 1) === name;

interface Group {
  name: "Default" | "Recent" | "Other";
  branches: string[];
}

/** The main branch, the ones visited lately, and the rest by name; a remote one only when no local one has its name. */
function grouped(list: BranchList): Group[] {
  const remote = list.remote.filter((name) => !list.local.some((local) => name.slice(name.indexOf("/") + 1) === local));
  const all = [...list.local, ...remote];
  const main = list.default;
  const first = main === null ? undefined : (all.find((name) => name === main) ?? remote.find((name) => name === `origin/${main}`));
  const recent = list.recent.filter((name) => name !== first && list.local.includes(name));
  const others = all.filter((name) => name !== first && !recent.includes(name)).sort((a, b) => a.localeCompare(b));
  return [
    { name: "Default", branches: first === undefined ? [] : [first] },
    { name: "Recent", branches: recent },
    { name: "Other", branches: others },
  ];
}

interface MenuProps extends Props {
  running: boolean;
  switchError: string | null;
  onChoose: Choose;
  onDelete: (branch: string) => void;
}

function BranchMenu({ root, current, running, switchError, onChoose, onDelete }: MenuProps) {
  const [query, setQuery] = useState("");
  const { branches, error: listError } = useBranches(root);
  const error = switchError ?? listError;
  const groups = (branches ? grouped(branches) : [])
    .map((group) => ({ ...group, branches: group.branches.filter((name) => name.toLowerCase().includes(query.toLowerCase())) }))
    .filter((group) => group.branches.length > 0);
  const isNew = branches !== null && query !== "" && !branches.local.includes(query) && !branches.remote.some((name) => isNamed(name, query));

  return (
    <div className="absolute inset-x-2 top-full z-10 mt-1 max-w-md rounded-lg border border-border bg-surface shadow-lg">
      <BranchSearch query={query} onChange={setQuery} />
      {error && (
        <p role="alert" className="max-h-24 overflow-auto whitespace-pre-wrap break-words px-3 py-2 text-xs text-red-400">
          {error}
        </p>
      )}
      {!branches && !error && <p className="px-3 py-2 text-sm text-muted">Loading branches…</p>}
      <BranchOptions
        groups={groups}
        updated={branches?.updated ?? {}}
        current={current}
        disabled={running}
        deletable={(branches?.local ?? []).filter((name) => name !== current && name !== branches?.default)}
        onChoose={onChoose}
        onDelete={onDelete}
      />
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

interface OptionsProps {
  groups: Group[];
  updated: Record<string, number>;
  current: string;
  disabled: boolean;
  /** The local branches that may be deleted. */
  deletable: string[];
  onChoose: Choose;
  onDelete: (branch: string) => void;
}

function BranchOptions({ groups, updated, current, disabled, deletable, onChoose, onDelete }: OptionsProps) {
  return (
    <div role="listbox" aria-label="Branches" className="max-h-72 overflow-auto p-1">
      {groups.map((group) => (
        <div key={group.name} role="group" aria-label={group.name} className="space-y-0.5">
          <p aria-hidden className="px-2.5 pb-1 pt-2 text-xs font-semibold text-muted">
            {group.name}
          </p>
          {group.branches.map((name) => (
            <div key={name} className="group/branch flex items-center">
              <BranchOption name={name} updated={updated[name]} selected={name === current} disabled={disabled} onChoose={onChoose} />
              {deletable.includes(name) && (
                <button
                  type="button"
                  className="icon-button shrink-0 opacity-0 group-hover/branch:opacity-100 focus-visible:opacity-100 disabled:opacity-0"
                  aria-label={`Delete branch ${name}`}
                  title="Delete branch"
                  disabled={disabled}
                  onClick={() => onDelete(name)}
                >
                  <Trash2 size={14} aria-hidden />
                </button>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

interface OptionProps {
  name: string;
  /** When its last commit was made; unknown for some. */
  updated: number | undefined;
  selected: boolean;
  disabled: boolean;
  onChoose: Choose;
}

function BranchOption({ name, updated, selected, disabled, onChoose }: OptionProps) {
  return (
    <button type="button" role="option" aria-selected={selected} disabled={disabled} title={name} className={`${ROW} ${selected ? "bg-hover" : ""}`} onClick={() => onChoose(name, false)}>
      <GitBranch size={14} className="shrink-0 text-muted" aria-hidden />
      <span data-branch className="min-w-0 flex-1 truncate">{name}</span>
      {updated !== undefined && <span className="shrink-0 whitespace-nowrap text-xs text-muted">{since(updated)}</span>}
      {selected && <Check size={14} className="shrink-0 text-muted" aria-hidden />}
    </button>
  );
}
