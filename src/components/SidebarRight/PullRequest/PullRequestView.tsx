import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { type Checks, type PrView, type PullRequest, prCurrent, prOpenPage, type Provider, type RequestState } from "../../../lib/tauri";
import { useGitStore } from "../../../store/useGitStore";
import { CreatePrDialog, WORDS } from "../../TerminalPane/CreatePrDialog";

/** What each service calls the thing. */
const NOUN: Record<Provider, string> = { github: "pull request", gitlab: "merge request" };

const STATES: Record<RequestState, string> = { open: "Open", merged: "Merged", closed: "Closed" };
const CHECKS: Record<Checks, string> = { passing: "Checks passing", failing: "Checks failing", pending: "Checks running" };
const CHECK_COLORS: Record<Checks, string> = { passing: "text-green-400", failing: "text-red-400", pending: "text-muted" };

interface Read {
  key: string;
  view: PrView | null;
  error: string | null;
}

/** The request of the branch; `null` while it is being read, and again after the branch or a refresh changes the question. */
function useRequest(root: string, branch: string | null, version: number): Read | null {
  const key = `${root}\n${branch}\n${version}`;
  const [read, setRead] = useState<Read | null>(null);

  useEffect(() => {
    if (branch === null) return;
    let current = true;
    prCurrent(root)
      .then((view) => current && setRead({ key, view, error: null }))
      .catch((failure: unknown) => current && setRead({ key, view: null, error: String(failure) }));
    return () => {
      current = false;
    };
  }, [root, branch, key]);

  return read?.key === key ? read : null;
}

export function PullRequestView({ root }: { root: string }) {
  const { cwd, status: stored, error: gitError, refresh } = useGitStore();
  const status = cwd === root ? stored : undefined;
  const [version, setVersion] = useState(0);
  const [creating, setCreating] = useState(false);
  const read = useRequest(root, status ? status.branch : null, version);
  const noun = NOUN[read?.view?.provider ?? "github"];

  useEffect(() => {
    void refresh(root);
  }, [root, refresh]);

  const reload = (): void => {
    void refresh(root);
    setVersion((current) => current + 1);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center px-3 py-1 text-xs">
        <button type="button" className="icon-button ml-auto" aria-label={`Refresh ${noun}`} title="Refresh" onClick={reload}>
          <RefreshCw size={14} aria-hidden />
        </button>
      </div>
      <Body status={status} gitError={gitError} read={read} onCreate={() => setCreating(true)} root={root} />
      {creating && status && (
        <CreatePrDialog
          folder={root}
          status={status}
          onClose={() => {
            setCreating(false);
            setVersion((current) => current + 1);
          }}
        />
      )}
    </div>
  );
}

interface BodyProps {
  root: string;
  status: ReturnType<typeof useGitStore.getState>["status"];
  gitError: string | null;
  read: Read | null;
  onCreate: () => void;
}

const NOTE = "break-words px-3 py-4 text-center text-sm text-muted";

function Body({ root, status, gitError, read, onCreate }: BodyProps) {
  if (gitError) return <p className={NOTE}>{gitError}</p>;
  if (status === null) return <p className={NOTE}>Not a git repository</p>;
  if (status === undefined || !read) return <p className={NOTE}>Loading…</p>;
  if (read.error !== null) {
    return (
      <p role="alert" className="select-text break-words px-3 py-2 text-xs text-red-400">
        {read.error}
      </p>
    );
  }
  const { provider, request } = read.view ?? { provider: "github" as const, request: null };
  const words = WORDS[provider];
  if (request) return <Request root={root} request={request} />;
  return (
    <div className="flex flex-col items-center gap-3 px-3 py-4 text-sm">
      <p className="break-words text-center text-muted">
        {status.branch} has no {NOUN[provider]} yet
      </p>
      <button type="button" className="rounded-md border border-border px-3 py-1.5 hover:bg-hover" onClick={onCreate}>
        {words.title}
      </button>
    </div>
  );
}

function Request({ root, request }: { root: string; request: PullRequest }) {
  const { number, title, state, draft, base, checks } = request;
  return (
    <div className="flex flex-col gap-2 px-3 py-2 text-sm">
      <p className="break-words font-medium">{title}</p>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
        <span>#{number}</span>
        <span className="text-fg">{STATES[state]}</span>
        {draft && state === "open" && <span>Draft</span>}
        <span className="truncate">into {base}</span>
      </p>
      {checks && <p className={`text-xs ${CHECK_COLORS[checks]}`}>{CHECKS[checks]}</p>}
      <button type="button" className="self-start rounded-md border border-border px-3 py-1.5 text-xs hover:bg-hover" onClick={() => void prOpenPage(root)}>
        Open on the web
      </button>
    </div>
  );
}
