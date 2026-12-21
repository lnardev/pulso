import { useEffect, useState } from "react";
import { type FileText, fsReadFile, fsWriteFile } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";
import { CodeEditor } from "./CodeEditor";
import type { Position } from "./CodeView";

/** What the interface says when the file is not the one that was read; see `write_text`. */
const CHANGED = "this file changed on disk";

interface Props {
  path: string;
  /** The file as last read from disk; read again by `reload`. */
  disk: FileText;
  reload: () => void;
  onPoint: (position: Position) => void;
  onDone: () => void;
}

const button = "rounded-full border border-border px-3 py-0.5 hover:text-fg disabled:opacity-40 disabled:hover:text-muted";

/** The editor of a text file, which keeps what was typed until it is saved and never writes over what changed on disk. */
export function FileEditor({ path, disk, reload, onPoint, onDone }: Props) {
  const draft = useAppStore((state) => state.drafts[path]);
  const setDraft = useAppStore((state) => state.setDraft);
  // The version on disk that what is typed sits over, and the text the editor started with.
  const [base, setBase] = useState({ saved: draft?.saved ?? disk.text, modified: draft?.modified ?? disk.modified });
  const [start, setStart] = useState({ text: draft?.text ?? disk.text, revision: 0 });
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** Starts over from what is on disk, dropping what was typed. */
  const adopt = (fresh: FileText): void => {
    setBase({ saved: fresh.text, modified: fresh.modified });
    setStart((current) => ({ text: fresh.text, revision: current.revision + 1 }));
    setDraft(path, null);
    setConflict(false);
    setError(null);
  };

  useEffect(() => {
    if (disk.modified === base.modified) return;
    if (useAppStore.getState().drafts[path]) setConflict(true);
    else adopt(disk);
    // Only a new read of the disk calls for this.
  }, [disk]);

  const change = (text: string): void => setDraft(path, text === base.saved ? null : { text, saved: base.saved, modified: base.modified });

  /** Saves the typed text over the version `modified` of the file. */
  const write = async (modified: number): Promise<void> => {
    const text = useAppStore.getState().drafts[path]?.text;
    if (text === undefined || busy) return;
    setBusy(true);
    try {
      const written = await fsWriteFile(path, text, modified);
      // More may have been typed while it was being saved.
      const now = useAppStore.getState().drafts[path]?.text ?? text;
      const next = { saved: text, modified: written };
      setBase(next);
      setDraft(path, now === text ? null : { text: now, ...next });
      setConflict(false);
      setError(null);
      reload();
    } catch (failure) {
      if (String(failure).startsWith(CHANGED)) setConflict(true);
      else setError(String(failure));
    } finally {
      setBusy(false);
    }
  };

  const latest = async (then: (fresh: FileText) => void | Promise<void>): Promise<void> => {
    try {
      await then(await fsReadFile(path));
    } catch (failure) {
      setError(String(failure));
    }
  };

  /** Writes over the file as it is now, unless it stopped being text that can be saved as it is. */
  const overwrite = (fresh: FileText): Promise<void> | void => {
    if (!fresh.editable) return setError("This file is no longer UTF-8 text. Reload it to see it.");
    return write(fresh.modified);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1 text-xs text-muted">
        {(conflict || error) && (
          <p role="alert" className="min-w-0 truncate text-red-400" title={error ?? undefined}>
            {error ?? "This file changed on disk since you opened it."}
          </p>
        )}
        {conflict && (
          <>
            <button type="button" className={button} onClick={() => void latest(overwrite)}>
              Overwrite
            </button>
            <button type="button" className={button} onClick={() => void latest((fresh) => { adopt(fresh); reload(); })}>
              Reload
            </button>
          </>
        )}
        <div className="ml-auto flex shrink-0 gap-2">
          <button type="button" className={button} disabled={!draft || busy} onClick={() => void write(base.modified)}>
            Save
          </button>
          <button type="button" className={button} disabled={Boolean(draft)} title={draft ? "Save or reload first" : undefined} onClick={onDone}>
            Done
          </button>
        </div>
      </div>
      <CodeEditor key={start.revision} initial={start.text} onChange={change} onSave={() => void write(base.modified)} onPoint={onPoint} />
    </div>
  );
}
