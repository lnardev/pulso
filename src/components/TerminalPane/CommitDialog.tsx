import { useState } from "react";
import { CHANGE_MARKS, toggled } from "../../lib/changes";
import { type ChangedFile, gitCommit, gitPush } from "../../lib/tauri";
import { isBusy, useGitStore } from "../../store/useGitStore";
import { BUTTON, Modal } from "./Modal";

interface Props {
  folder: string;
  files: ChangedFile[];
  onClose: () => void;
}

/**
 * Commits, and pushes if asked, as one action. A failed commit keeps the window and
 * the message; once committed there is nothing left to do in it.
 */
function useCommit({ folder, onClose }: Omit<Props, "files">) {
  const run = useGitStore((state) => state.run);
  return (paths: string[], message: string, push: boolean): Promise<boolean> =>
    run(folder, async () => {
      const committed = await gitCommit(folder, paths, message);
      onClose();
      return push ? gitPush(folder) : committed;
    });
}

export function CommitDialog({ folder, files, onClose }: Props) {
  // What is unticked, so that a file that appears meanwhile starts ticked.
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState("");
  const busy = useGitStore((state) => isBusy(state, folder));
  const error = useGitStore((state) => state.runs[folder]?.error ?? null);
  const commit = useCommit({ folder, onClose });
  const paths = files.map((file) => file.path).filter((path) => !excluded.has(path));
  const ready = !busy && paths.length > 0 && message.trim() !== "";

  return (
    <Modal title="Commit changes" onClose={onClose} locked={busy}>
      <FileChoices files={files} excluded={excluded} onToggle={(path) => setExcluded((current) => toggled(current, path))} />
      <MessageField message={message} onChange={setMessage} />
      {error && (
        <pre role="alert" className="max-h-40 shrink-0 overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-red-400">
          {error}
        </pre>
      )}
      <CommitButtons ready={ready} busy={busy} onCancel={onClose} onCommit={(push) => void commit(paths, message, push)} />
    </Modal>
  );
}

function MessageField({ message, onChange }: { message: string; onChange: (message: string) => void }) {
  return (
    <textarea
      autoFocus
      aria-label="Message"
      placeholder="Commit message"
      rows={4}
      className="shrink-0 resize-y rounded-md border border-border bg-surface p-2 font-mono text-sm"
      value={message}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

interface ButtonsProps {
  ready: boolean;
  /** A commit under way cannot be taken back, so there is nothing to cancel. */
  busy: boolean;
  onCancel: () => void;
  onCommit: (push: boolean) => void;
}

function CommitButtons({ ready, busy, onCancel, onCommit }: ButtonsProps) {
  return (
    <div className="flex justify-end gap-2">
      <button type="button" className={BUTTON} disabled={busy} onClick={onCancel}>
        Cancel
      </button>
      <button type="button" className={BUTTON} disabled={!ready} onClick={() => onCommit(true)}>
        Commit and push
      </button>
      <button type="button" className={BUTTON} disabled={!ready} onClick={() => onCommit(false)}>
        Commit
      </button>
    </div>
  );
}

interface ChoicesProps {
  files: ChangedFile[];
  excluded: ReadonlySet<string>;
  onToggle: (path: string) => void;
}

function FileChoices({ files, excluded, onToggle }: ChoicesProps) {
  return (
    <ul aria-label="Files" className="max-h-60 shrink-0 space-y-0.5 overflow-auto rounded-md border border-border p-1.5">
      {files.map((file) => (
        <li key={file.path}>
          <label className="flex items-center gap-3 rounded-md px-2 py-1.5 hover:bg-hover">
            <input type="checkbox" checked={!excluded.has(file.path)} onChange={() => onToggle(file.path)} />
            <span aria-hidden title={file.kind} className={`w-3 shrink-0 font-mono text-xs ${file.kind === "conflicted" ? "text-red-400" : "text-muted"}`}>
              {CHANGE_MARKS[file.kind]}
            </span>
            <span className="truncate font-mono text-xs">{file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}
