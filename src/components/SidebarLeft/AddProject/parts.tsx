import { type FormEvent, type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { openProject } from "../../../lib/openProject";
import { pickDirectory } from "../../../lib/tauri";
import { useAppStore } from "../../../store/useAppStore";

export const INPUT = "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-fg";
export const BUTTON = "shrink-0 rounded-lg bg-hover px-4 py-2 text-sm text-fg hover:brightness-125 disabled:opacity-50";

export type Opener = ReturnType<typeof useOpen>;

function useMounted(): RefObject<boolean> {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}

/** A closed window cannot show a failure, so the workspace list does. */
function notify(failure: unknown): void {
  useAppStore.getState().setNotice(`Could not add the project. ${String(failure)}`);
}

/** Runs one action at a time that ends with the folder to open, then closes the window. */
export function useOpen(onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useMounted();
  const running = useRef(false);

  const open = async (folder: () => Promise<string | null>): Promise<void> => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const path = await folder();
      if (path) openProject(path);
      if (path && mounted.current) onClose();
    } catch (failure) {
      if (mounted.current) setError(String(failure));
      else notify(failure);
    }
    running.current = false;
    if (mounted.current) setBusy(false);
  };

  const dismiss = useCallback(() => setError(null), []);

  return { busy, error, open, dismiss };
}

interface PanelProps {
  onSubmit: () => void;
  action: string;
  disabled: boolean;
  error: string | null;
  hints?: ReactNode;
  children: ReactNode;
}

/** The body of one tab: its fields, any error, and the button that submits it. */
export function TabForm({ onSubmit, action, disabled, error, hints, children }: PanelProps) {
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!disabled) onSubmit();
  };

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-6 pb-4">
        {children}
        {error && (
          <p role="alert" className="max-h-24 shrink-0 select-text overflow-auto whitespace-pre-wrap break-words text-xs text-red-400">
            {error}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center justify-between border-t border-border px-6 py-4">
        <div className="flex gap-4 text-xs text-muted">{hints}</div>
        <button type="submit" disabled={disabled} className="rounded-full bg-blue-600 px-4 py-1.5 text-sm text-white hover:bg-blue-500 disabled:opacity-50">
          {action}
        </button>
      </div>
    </form>
  );
}

/** Where a new folder goes, typed or browsed. */
export function LocationField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const browse = (): void => {
    void pickDirectory()
      .then((path) => path && onChange(path))
      .catch((failure: unknown) => useAppStore.getState().setNotice(`Could not open the folder dialog. ${String(failure)}`));
  };

  return (
    <div className="flex items-end gap-2">
      <label className="min-w-0 flex-1 text-xs text-muted">
        Location
        <input type="text" className={`mt-1 ${INPUT}`} spellCheck={false} autoCorrect="off" autoCapitalize="off" value={value} onChange={(event) => onChange(event.target.value)} />
      </label>
      <button type="button" className={BUTTON} onClick={browse}>
        Browse
      </button>
    </div>
  );
}
