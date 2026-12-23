import { useEffect, useState } from "react";
import { gitPush, type GitStatus, prCreate, type PrPrefill, prPrefill, type Provider } from "../../lib/tauri";
import { isBusy, useGitStore } from "../../store/useGitStore";
import { BUTTON, Modal } from "./Modal";
import { useBranchRequest } from "../../store/useBranchRequest";

const FIELD = "shrink-0 rounded-md border border-border bg-surface p-2 text-sm";

/** GitHub and GitLab name the same thing differently. */
export const WORDS: Record<Provider, { title: string; action: string; request: string }> = {
  github: { title: "Create pull request", action: "Create PR", request: "a pull request" },
  gitlab: { title: "Create merge request", action: "Create MR", request: "a merge request" },
};

interface Props {
  folder: string;
  status: GitStatus;
  onClose: () => void;
}

interface PullRequest {
  title: string;
  body: string;
  draft: boolean;
}

/** The last subject and the base branch, to fill the form with. */
function usePrefill(folder: string): { prefill: PrPrefill | null; error: string | null } {
  const [prefill, setPrefill] = useState<PrPrefill | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    prPrefill(folder)
      .then((found) => {
        if (current) setPrefill(found);
      })
      .catch((failure: unknown) => {
        if (current) setError(String(failure));
      });
    return () => {
      current = false;
    };
  }, [folder]);

  return { prefill, error };
}

/** Publishes what the remote does not have yet, then asks for the request, as one action. */
function useCreatePr({ folder, status, onClose }: Props) {
  const run = useGitStore((state) => state.run);
  return ({ title, body, draft }: PullRequest): Promise<boolean> =>
    run(folder, async () => {
      if (status.upstream === null || status.ahead > 0) await gitPush(folder);
      const address = await prCreate(folder, title, body, draft);
      // Not waited for: the request is made, whatever asking about it answers.
      void useBranchRequest.getState().reload(folder, status.branch);
      onClose();
      return address;
    });
}

export function CreatePrDialog(props: Props) {
  const { folder, status, onClose } = props;
  const { prefill, error: unread } = usePrefill(folder);
  // The title is `null` until typed, so a late suggestion never replaces what was written.
  const [form, setForm] = useState<{ title: string | null; body: string; draft: boolean }>({ title: null, body: "", draft: false });
  const busy = useGitStore((state) => isBusy(state, folder));
  const failed = useGitStore((state) => state.runs[folder]?.error ?? null);
  const createPr = useCreatePr(props);
  const pullRequest = { ...form, title: form.title ?? prefill?.title ?? "" };
  const onBase = prefill?.base === status.branch;
  const error = failed ?? unread;
  const words = WORDS[prefill?.provider ?? "github"];

  return (
    <Modal title={words.title} onClose={onClose} locked={busy}>
      <Fields {...pullRequest} onChange={(change) => setForm((current) => ({ ...current, ...change }))} />
      {onBase && <p className="text-xs text-muted">You are on {status.branch}, the base branch. Switch to another branch to open {words.request}.</p>}
      {error && (
        <pre role="alert" className="max-h-40 shrink-0 select-text overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-red-400">
          {error}
        </pre>
      )}
      <Actions action={words.action} ready={!busy && !onBase && pullRequest.title.trim() !== ""} busy={busy} onCancel={onClose} onCreate={() => void createPr(pullRequest)} />
    </Modal>
  );
}

function Fields({ title, body, draft, onChange }: PullRequest & { onChange: (change: Partial<PullRequest>) => void }) {
  return (
    <>
      <input autoFocus aria-label="Title" placeholder="Title" className={FIELD} value={title} onChange={(event) => onChange({ title: event.target.value })} />
      <textarea aria-label="Description" placeholder="Description" rows={6} className={`${FIELD} resize-y font-mono`} value={body} onChange={(event) => onChange({ body: event.target.value })} />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={draft} onChange={(event) => onChange({ draft: event.target.checked })} />
        Draft
      </label>
    </>
  );
}

interface ActionsProps {
  action: string;
  ready: boolean;
  /** A request being created cannot be taken back, so there is nothing to cancel. */
  busy: boolean;
  onCancel: () => void;
  onCreate: () => void;
}

function Actions({ action, ready, busy, onCancel, onCreate }: ActionsProps) {
  return (
    <div className="flex justify-end gap-2">
      <button type="button" className={BUTTON} disabled={busy} onClick={onCancel}>
        Cancel
      </button>
      <button type="button" className={BUTTON} disabled={!ready} onClick={onCreate}>
        {busy ? "Creating…" : action}
      </button>
    </div>
  );
}
