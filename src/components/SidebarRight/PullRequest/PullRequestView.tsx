import { ExternalLink, GitMerge, GitPullRequest, GitPullRequestArrow, GitPullRequestClosed, GitPullRequestDraft, type LucideIcon, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { type PrView, type PullRequest, prCurrent, prOpenPage, type RequestState } from "../../../lib/tauri";
import { useGitStore } from "../../../store/useGitStore";
import { CreatePrDialog, WORDS } from "../../TerminalPane/CreatePrDialog";
import { CHECK_LOOKS, Pill, PILL_COLORS } from "../../Hosting/Pill";
import { CHECKS, MARK, NOUN } from "./words";

interface PillLook {
  label: string;
  Icon: LucideIcon;
  color: string;
}

const STATES: Record<RequestState, PillLook> = {
  open: { label: "Open", Icon: GitPullRequest, color: PILL_COLORS.green },
  merged: { label: "Merged", Icon: GitMerge, color: PILL_COLORS.violet },
  closed: { label: "Closed", Icon: GitPullRequestClosed, color: PILL_COLORS.red },
};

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
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Body status={status} gitError={gitError} read={read} onCreate={() => setCreating(true)} root={root} />
      </div>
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
  if (request) return <Request root={root} branch={status.branch} mark={MARK[provider]} request={request} />;
  return (
    <div className="m-3 flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-3 py-6 text-sm">
      <GitPullRequestArrow size={24} className="text-muted" aria-hidden />
      <p className="break-all text-center text-muted">
        {status.branch} has no {NOUN[provider]} yet
      </p>
      <button type="button" className="rounded-md border border-border bg-hover px-3 py-1.5 font-medium" onClick={onCreate}>
        {words.title}
      </button>
    </div>
  );
}

function Request({ root, branch, mark, request }: { root: string; branch: string; mark: string; request: PullRequest }) {
  const { number, title, state, draft, base, checks } = request;
  const [failed, setFailed] = useState<string | null>(null);
  const openPage = (): void => {
    setFailed(null);
    prOpenPage(root).catch((failure: unknown) => setFailed(String(failure)));
  };
  return (
    <article className="m-3 flex flex-col gap-3 rounded-lg border border-border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto rounded-md border border-border px-1.5 py-0.5 text-xs">{`${mark}${number}`}</span>
        {draft && state === "open" && <Pill label="Draft" Icon={GitPullRequestDraft} color={PILL_COLORS.plain} />}
        <Pill {...STATES[state]} />
      </div>
      <p className="break-words font-medium">{title}</p>
      <div className="flex flex-col gap-1 rounded-md bg-hover px-2 py-1.5 font-mono text-xs">
        <span className="break-all">{branch}</span>
        <span className="break-all text-muted">into {base}</span>
      </div>
      {checks && (
        <div>
          <Pill label={CHECKS[checks]} {...CHECK_LOOKS[checks]} />
        </div>
      )}
      <button
        type="button"
        className="flex items-center justify-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs hover:bg-hover"
        onClick={openPage}
      >
        <ExternalLink size={12} aria-hidden />
        Open on the web
      </button>
      {failed && (
        <p role="alert" className="select-text break-words text-xs text-red-400">
          {failed}
        </p>
      )}
    </article>
  );
}
