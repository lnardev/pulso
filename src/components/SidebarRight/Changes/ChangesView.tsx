import { FileDiff, History, type LucideIcon, Minus, Plus, RefreshCw, Undo2, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { canDiscard, canStage, canUnstage, type ChangeFilter, selectionOf, sortChanges, totals, visibleChanges } from "../../../lib/changes";
import { baseName } from "../../../lib/paths";
import { confirmAbortMerge, confirmDiscard, gitAbortMerge, gitDiscard, gitStage, gitUnstage, type ChangedFile, type GitStatus } from "../../../lib/tauri";
import { useAppStore } from "../../../store/useAppStore";
import { useBranchRequest } from "../../../store/useBranchRequest";
import { draftOf, useCommitDraft } from "../../../store/useCommitDraft";
import { isBusy, useGitStore } from "../../../store/useGitStore";
import { chosenLines, useLineSelection } from "../../../store/useLineSelection";
import { BranchPicker } from "./BranchPicker";
import { ChangeList, type FileActions } from "./ChangeList";
import { HistoryView } from "./HistoryView";
import { CommitBox } from "./CommitBox";
import { LeftChanges } from "./LeftChanges";
import { LineCounts } from "./LineCounts";
import { RequestBadge } from "./RequestBadge";
import { SyncButton } from "./SyncButton";

const FILTERS: Record<ChangeFilter, string> = { all: "All changes", staged: "Staged", unstaged: "Unstaged" };

function noteFor(status: GitStatus | null | undefined): string | null {
  if (status === undefined) return "Loading changes…";
  return status === null ? "Not a git repository" : null;
}

type Open = (path: string, filter: ChangeFilter) => void;
type Mode = "changes" | "history";

/** In a narrow panel the tabs keep their icon and the count, so they never get cut off. The names stay readable to assistive technology. */
const NARROW = "@max-[15rem]:sr-only";

function Modes({ mode, count, onSelect }: { mode: Mode; count: number | null; onSelect: (mode: Mode) => void }) {
  const tab = (value: Mode, label: string, Icon: LucideIcon, badge: number | null) => (
    <button
      key={value}
      type="button"
      role="tab"
      aria-selected={mode === value}
      title={label}
      className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap border-b-2 px-1 py-1.5 text-sm ${mode === value ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg"}`}
      onClick={() => onSelect(value)}
    >
      <Icon size={14} className="shrink-0" aria-hidden />
      <span className={`truncate ${NARROW}`}>{label}</span>
      {badge !== null && badge > 0 && <span className="shrink-0 rounded-full bg-hover px-1.5 text-xs">{badge}</span>}
    </button>
  );
  return (
    <div role="tablist" aria-label="Changes and history" className="@container flex shrink-0 overflow-hidden border-b border-border">
      {tab("changes", "Changes", FileDiff, count)}
      {tab("history", "History", History, null)}
    </div>
  );
}

interface Props {
  root: string;
  onOpen: Open;
  onOpenCommit: (hash: string, path: string) => void;
  /** Shows the request of the branch. */
  onOpenRequest: () => void;
  /** Chooses the repository, when the workspace has several. */
  picker?: ReactNode;
}

export function ChangesView({ root, onOpen, onOpenCommit, onOpenRequest, picker }: Props) {
  const [mode, setMode] = useState<Mode>("changes");
  const { cwd, status: stored, error, refresh } = useGitStore();
  // Until this folder's first answer, the stored status belongs to another one.
  const status = cwd === root ? stored : undefined;
  const note = error ?? noteFor(status);

  useEffect(() => {
    void refresh(root);
  }, [root, refresh]);

  /** Git and the service, which may have changed without the branch changing. */
  const reload = (): void => {
    void refresh(root);
    if (status) void useBranchRequest.getState().reload(root, status.branch);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className={`relative flex shrink-0 items-center px-3 py-1.5 text-sm ${picker ? "@container z-10 gap-1" : "gap-2"}`}>
        {picker}
        {status && <BranchPicker root={root} current={status.branch} changes={status.files.length} compact={Boolean(picker)} />}
        {status && <RequestBadge root={root} branch={status.branch} onOpen={onOpenRequest} />}
        <button type="button" className="icon-button ml-auto" aria-label="Refresh changes" title="Refresh changes" onClick={reload}>
          <RefreshCw size={16} aria-hidden />
        </button>
      </div>
      {status && <LeftChanges root={root} branch={status.branch} />}
      {!note && status && <SyncButton root={root} status={status} />}
      {note && (
        <p role={error ? "alert" : undefined} className={`break-words px-3 py-2 text-sm ${error ? "text-red-400" : "text-muted"}`}>
          {note}
        </p>
      )}
      {!note && status && <Modes mode={mode} count={status.files.length} onSelect={setMode} />}
      {/* Hidden rather than unmounted, so a message being written and the ticks stay. */}
      {!note && status && (
        <div hidden={mode !== "changes"} className="flex min-h-0 flex-1 flex-col">
          <Changes root={root} status={status} onOpen={onOpen} />
        </div>
      )}
      {mode === "history" && <HistoryView root={root} onOpen={onOpenCommit} />}
    </div>
  );
}

const ICON_BUTTON = "icon-button disabled:opacity-40";

function Changes({ root, status, onOpen }: { root: string; status: GitStatus; onOpen: Open }) {
  const [filter, setFilter] = useState<ChangeFilter>("all");
  const [failure, setFailure] = useState<string | null>(null);
  const busy = useGitStore((state) => isBusy(state, root));
  const excluded = useCommitDraft((state) => draftOf(state, root).excluded);
  const everything = status.files.map((file) => file.path);
  const picks = useLineSelection((state) => state.picks);
  // A file with every line left out is as good as unticked; one with some left out is mixed.
  const { partial, none } = chosenLines(picks, root, everything.filter((path) => !excluded.has(path)));
  const left = new Set([...excluded, ...none]);
  const mixed = new Set(partial.map((file) => file.path));
  const included = everything.filter((path) => !left.has(path));
  const tick = (paths: string[]): void => {
    const all = selectionOf(paths, left, mixed) === "all";
    // Ticking brings back the lines that were left out.
    if (!all) useLineSelection.getState().restore(root, paths);
    const next = new Set(excluded);
    for (const path of paths) all ? next.add(path) : next.delete(path);
    useCommitDraft.getState().edit(root, { excluded: next });
  };
  useEffect(() => {
    useCommitDraft.getState().prune(root, status.files.map((file) => file.path));
  }, [root, status.files]);
  const changes = visibleChanges(status.files, filter);
  const files = changes.map((change) => change.file);
  const pathsOf = (applies: (file: ChangedFile) => boolean): string[] => files.filter(applies).map((file) => file.path);

  /** Runs one change of the repository, and keeps what went wrong to show. */
  const change = async (action: () => Promise<string>): Promise<void> => {
    // A busy folder starts nothing, so a failure below is always this change's own.
    if (isBusy(useGitStore.getState(), root)) return;
    setFailure(null);
    const done = await useGitStore.getState().run(root, action);
    if (!done) setFailure(useGitStore.getState().runs[root]?.error ?? "The change failed");
  };
  const stage = (paths: string[]): Promise<void> => change(() => gitStage(root, paths));
  const unstage = (paths: string[]): Promise<void> => change(() => gitUnstage(root, paths));
  const discard = async (paths: string[], what: string): Promise<void> => {
    if (await confirmDiscard(what)) await change(() => gitDiscard(root, paths));
  };
  /** A file in conflict is solved in the editor; any other shows its diff. */
  const select = (path: string): void => {
    if (status.files.find((file) => file.path === path)?.kind !== "conflicted") return onOpen(path, filter);
    // Git writes paths from the top of the repository, which may be above this folder.
    const folder = `${root}/`;
    const whole = `${folder.slice(0, folder.length - status.prefix.length)}${path}`;
    useAppStore.getState().openFile(whole);
    useAppStore.getState().setFileSource(whole, true);
  };
  const abortMerge = async (): Promise<void> => {
    if (await confirmAbortMerge()) await change(() => gitAbortMerge(root));
  };
  const actions: FileActions = {
    disabled: busy,
    excluded: left,
    mixed,
    tick,
    stage: (file) => void stage([file.path]),
    unstage: (file) => void unstage([file.path]),
    discard: (file) => void discard([file.path], baseName(file.path)),
  };
  // A filter shows one side of the files, and the summary acts on the sides in view.
  const [staging, unstaging, discarding] = [
    filter === "staged" ? [] : pathsOf(canStage),
    filter === "unstaged" ? [] : pathsOf(canUnstage),
    filter === "staged" ? [] : pathsOf(canDiscard),
  ];

  return (
    <>
      <div role="group" aria-label="Summary" className="flex shrink-0 items-center justify-between gap-2 px-3 py-1.5">
        <select aria-label="Filter changes" className="rounded-md border border-border bg-bg px-1 py-0.5 text-sm" value={filter} onChange={(event) => setFilter(event.target.value as ChangeFilter)}>
          {Object.entries(FILTERS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <span className="flex items-center gap-1">
          {discarding.length > 0 && (
            <button type="button" className={ICON_BUTTON} aria-label="Discard all" title="Discard all changes" disabled={busy} onClick={() => void discard(discarding, discarding.length === 1 ? "1 file" : `${discarding.length} files`)}>
              <Undo2 size={16} aria-hidden />
            </button>
          )}
          {unstaging.length > 0 && (
            <button type="button" className={ICON_BUTTON} aria-label="Unstage all" title="Unstage all changes" disabled={busy} onClick={() => void unstage(unstaging)}>
              <Minus size={16} aria-hidden />
            </button>
          )}
          {staging.length > 0 && (
            <button type="button" className={ICON_BUTTON} aria-label="Stage all" title="Stage all changes" disabled={busy} onClick={() => void stage(staging)}>
              <Plus size={16} aria-hidden />
            </button>
          )}
          <LineCounts {...totals(changes)} />
        </span>
      </div>
      <label className="flex shrink-0 items-center gap-2.5 border-b border-border px-4 py-1.5 text-sm">
        <input
          type="checkbox"
          checked={selectionOf(everything, left, mixed) === "all"}
          ref={(box) => {
            if (box) box.indeterminate = selectionOf(everything, left, mixed) === "some";
          }}
          onChange={() => tick(everything)}
        />
        {everything.length} changed {everything.length === 1 ? "file" : "files"}
      </label>
      {status.merging && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-1.5 text-sm">
          <span className="text-muted">Merge in progress</span>
          <button type="button" className="rounded-md border border-border px-2 py-0.5 hover:bg-hover disabled:opacity-40" disabled={busy} onClick={() => void abortMerge()}>
            Abort merge
          </button>
        </div>
      )}
      {failure && (
        <p role="alert" className="flex items-start gap-2 break-words px-3 py-1 text-sm text-red-400">
          <span className="min-w-0 flex-1">{failure}</span>
          <button type="button" className="icon-button shrink-0" aria-label="Dismiss" onClick={() => setFailure(null)}>
            <X size={14} aria-hidden />
          </button>
        </p>
      )}
      {changes.length === 0 && <p className="px-3 py-2 text-sm text-muted">No changes</p>}
      <div className="min-h-0 flex-1 overflow-auto pb-2">
        <ChangeList changes={sortChanges(changes)} onSelect={select} actions={actions} />
      </div>
      <CommitBox root={root} branch={status.branch} paths={included} partial={partial} />
    </>
  );
}
