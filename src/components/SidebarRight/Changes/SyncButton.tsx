import { ArrowDown, ArrowUp, RefreshCw, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { type SyncAction, since, syncAction } from "../../../lib/changes";
import { type GitStatus, gitFetch, gitLastFetched, gitPull, gitPush } from "../../../lib/tauri";
import { isBusy, useGitStore } from "../../../store/useGitStore";

const TITLES: Record<SyncAction, string> = { publish: "Publish branch", pull: "Pull origin", push: "Push origin", fetch: "Fetch origin" };
const ICONS = { publish: Upload, pull: ArrowDown, push: ArrowUp, fetch: RefreshCw };
const RUN = { publish: gitPush, pull: gitPull, push: gitPush, fetch: gitFetch };

const commits = (count: number): string => `${count} commit${count === 1 ? "" : "s"}`;

/** When the remote was last read; `undefined` until known. Read again after each action of the folder. */
function useLastFetched(root: string, busy: boolean): number | null | undefined {
  const [at, setAt] = useState<number | null | undefined>(undefined);

  useEffect(() => {
    if (busy) return;
    let current = true;
    gitLastFetched(root)
      .then((found) => current && setAt(found))
      .catch(() => current && setAt(null));
    return () => {
      current = false;
    };
  }, [root, busy]);

  return at;
}

/** The time now, moved on each half minute so that "ago" stays true. */
function useNow(): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function subtitle(action: SyncAction, { ahead, behind }: GitStatus, fetched: number | null | undefined, now: number): string {
  if (action === "pull") return `${commits(behind)} behind`;
  if (action === "push") return `${commits(ahead)} ahead`;
  if (action === "publish") return "Publish this branch to origin";
  if (fetched === undefined) return "";
  return fetched === null ? "Never fetched" : `Last fetched ${since(fetched, now)}`;
}

/** The one thing to do with the remote: publish, pull, push or fetch, as GitHub Desktop offers it. */
export function SyncButton({ root, status }: { root: string; status: GitStatus }) {
  const busy = useGitStore((state) => isBusy(state, root));
  const [failure, setFailure] = useState<string | null>(null);
  const fetched = useLastFetched(root, busy);
  const now = useNow();
  const action = syncAction(status);
  const Icon = busy ? RefreshCw : ICONS[action];

  const press = async (): Promise<void> => {
    setFailure(null);
    const done = await useGitStore.getState().run(root, () => RUN[action](root));
    if (!done) setFailure(useGitStore.getState().runs[root]?.error ?? "It failed");
  };

  return (
    <>
      <button type="button" disabled={busy} className="flex w-full items-center gap-3 border-b border-border px-4 py-2 text-left hover:bg-hover disabled:opacity-60" onClick={() => void press()}>
        <Icon size={16} className={`shrink-0 ${busy ? "animate-spin" : ""}`} aria-hidden />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{TITLES[action]}</span>
          <span className="block truncate text-xs text-muted">{subtitle(action, status, fetched, now)}</span>
        </span>
      </button>
      {failure && (
        <pre role="alert" className="max-h-32 shrink-0 overflow-auto whitespace-pre-wrap break-words px-4 py-1 font-mono text-xs text-red-400">
          {failure}
        </pre>
      )}
    </>
  );
}
