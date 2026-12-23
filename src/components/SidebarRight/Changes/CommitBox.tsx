import { useState } from "react";
import { commitMessage } from "../../../lib/changes";
import { gitCommit, type PartialFile } from "../../../lib/tauri";
import { draftOf, useCommitDraft } from "../../../store/useCommitDraft";
import { isBusy, useGitStore } from "../../../store/useGitStore";
import { useLineSelection } from "../../../store/useLineSelection";

const FIELD = "w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm";

interface Props {
  root: string;
  branch: string;
  /** The files that go in this commit. */
  paths: string[];
  /** Of those, the files that go in with only some of their lines. */
  partial: PartialFile[];
}

/** The summary and description of a commit, and the button that makes it. A failed commit keeps both. */
export function CommitBox({ root, branch, paths, partial }: Props) {
  const { summary, description } = useCommitDraft((state) => draftOf(state, root));
  const edit = useCommitDraft((state) => state.edit);
  const [failure, setFailure] = useState<string | null>(null);
  const busy = useGitStore((state) => isBusy(state, root));
  const ready = !busy && paths.length > 0 && summary.trim() !== "";

  const commit = async (): Promise<void> => {
    setFailure(null);
    const done = await useGitStore.getState().run(root, () => gitCommit(root, paths, commitMessage(summary, description), partial));
    if (done) {
      // What was unticked stays out of the next commit too.
      edit(root, { summary: "", description: "" });
      useLineSelection.getState().clear(root);
    } else setFailure(useGitStore.getState().runs[root]?.error ?? "The commit failed");
  };

  return (
    <div role="group" aria-label="Commit" className="flex shrink-0 flex-col gap-2 border-t border-border p-3">
      <input aria-label="Summary" placeholder="Summary (required)" className={FIELD} value={summary} onChange={(event) => edit(root, { summary: event.target.value })} />
      <textarea aria-label="Description" placeholder="Description" rows={3} className={`${FIELD} resize-y`} value={description} onChange={(event) => edit(root, { description: event.target.value })} />
      {failure && (
        <pre role="alert" className="max-h-32 overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-red-400">
          {failure}
        </pre>
      )}
      <button type="button" className="truncate rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50" disabled={!ready} onClick={() => void commit()}>
        Commit {paths.length === 1 ? "1 file" : `${paths.length} files`} to {branch}
      </button>
    </div>
  );
}
