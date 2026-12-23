import { ChevronDown, GitBranch, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { gitPush, type GitStatus, type Workspace } from "../../lib/tauri";
import { useDismiss } from "../../lib/useDismiss";
import { isBusy, useGitStore } from "../../store/useGitStore";
import { CommitDialog } from "./CommitDialog";
import { CreatePrDialog } from "./CreatePrDialog";
import { GitMenu } from "./GitMenu";
import { GitResult } from "./GitResult";
import { MergeDialog } from "./MergeDialog";

type DialogKind = "commit" | "merge" | "pr";

/** The status of the folder, read again when the window gets the focus back. */
function useFolderStatus(folder: string): GitStatus | null | undefined {
  const status = useGitStore((state) => (state.cwd === folder ? state.status : undefined));
  const refresh = useGitStore((state) => state.refresh);

  useEffect(() => {
    const read = (): void => void refresh(folder);
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [folder, refresh]);

  return status;
}

/** Which window is open. Opening one forgets the last answer and reads the folder again. */
function useGitDialog(folder: string) {
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const open = (kind: DialogKind): void => {
    const store = useGitStore.getState();
    store.dismissRun(folder);
    void store.refresh(folder);
    setDialog(kind);
  };
  return { dialog, open, close: () => setDialog(null) };
}

interface DueProps {
  status: GitStatus;
  folder: string;
  /** Called first, to put away whatever else is open. */
  onPress: () => void;
  onCommit: () => void;
}

/** The action that is due: committing what changed, or else pushing what was committed. */
function DueAction({ status, folder, onPress, onCommit }: DueProps) {
  const busy = useGitStore((state) => isBusy(state, folder));
  const run = useGitStore((state) => state.run);
  const changed = status.files.length > 0;
  if (!changed && status.ahead === 0) return null;
  const press = (): void => {
    onPress();
    if (changed) onCommit();
    else void run(folder, () => gitPush(folder));
  };

  return (
    <button
      type="button"
      disabled={busy}
      className="rounded-md border border-border px-2 py-0.5 text-xs hover:bg-hover disabled:opacity-50"
      onClick={press}
    >
      {changed ? "Commit" : "Push"}
    </button>
  );
}

function MenuToggle({ open, disabled, onToggle }: { open: boolean; disabled: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="icon-button flex items-center disabled:opacity-50"
      aria-label="Git actions"
      aria-haspopup="menu"
      aria-expanded={open}
      disabled={disabled}
      onClick={onToggle}
    >
      <GitBranch size={14} aria-hidden />
      <ChevronDown size={12} aria-hidden />
    </button>
  );
}

/** The action that is due, and a menu with every Git action of the project. */
export function GitButton({ workspace, repository }: { workspace: Workspace; repository?: string }) {
  const folder = workspace.path;
  const status = useFolderStatus(folder);
  const busy = useGitStore((state) => isBusy(state, folder));
  const { dialog, open, close } = useGitDialog(folder);
  const [menu, setMenu] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  useDismiss(wrapper, menu, () => setMenu(false));

  if (!status) return null;

  return (
    <div ref={wrapper} className="relative flex shrink-0 items-center gap-0.5">
      {repository && (
        <span title={`Git acts on ${workspace.path}`} className="max-w-28 truncate pr-1 text-xs text-muted @max-sm:hidden">
          {repository}
        </span>
      )}
      {busy && <LoaderCircle size={14} aria-label="Git is working" className="animate-spin text-muted" />}
      <DueAction status={status} folder={folder} onPress={() => setMenu(false)} onCommit={() => open("commit")} />
      <MenuToggle open={menu} disabled={busy} onToggle={() => setMenu(!menu)} />
      {menu && <GitMenu workspace={workspace} onClose={() => setMenu(false)} onDialog={open} />}
      {dialog === "commit" && <CommitDialog folder={folder} files={status.files} onClose={close} />}
      {dialog === "merge" && <MergeDialog folder={folder} current={status.branch} onClose={close} />}
      {dialog === "pr" && <CreatePrDialog folder={folder} status={status} onClose={close} />}
      {!dialog && <GitResult folder={folder} />}
    </div>
  );
}
