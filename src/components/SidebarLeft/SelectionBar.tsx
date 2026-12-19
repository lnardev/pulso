import { Archive, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { confirmAndArchive } from "../../lib/confirmAndArchive";
import type { Workspace } from "../../lib/tauri";
import { useEscape } from "../../lib/useEscape";
import { useAppStore } from "../../store/useAppStore";

/** One after another, so each project with running terminals is asked about on its own. */
async function archiveAll(workspaces: Workspace[]): Promise<void> {
  useAppStore.getState().endSelection();
  for (const { id, name } of workspaces) await confirmAndArchive(id, name);
}

/** Holds the keyboard while it is shown, so Escape and the rest are not typed into the terminal. */
function useKeyboard() {
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = bar.current;
    const before = document.activeElement as HTMLElement | null;
    node?.focus();
    return () => {
      // Given back only if nothing else was chosen in the meantime.
      if (document.activeElement === document.body || node?.contains(document.activeElement)) before?.focus();
    };
  }, []);

  return bar;
}

/** What can be done with the ticked projects; Escape leaves the selection. */
export function SelectionBar({ picked }: { picked: Workspace[] }) {
  const endSelection = useAppStore((state) => state.endSelection);
  useEscape(endSelection);
  const bar = useKeyboard();

  return (
    <div ref={bar} role="toolbar" tabIndex={-1} aria-label="Selected workspaces" className="flex items-center gap-1 rounded py-1 pl-1 text-xs outline-none">
      <span className="mr-auto truncate text-muted">{picked.length} selected</span>
      <button type="button" className="icon-button disabled:opacity-40" aria-label="Archive" title="Archive selected" disabled={picked.length === 0} onClick={() => void archiveAll(picked)}>
        <Archive size={14} aria-hidden />
      </button>
      <button type="button" className="icon-button" aria-label="Cancel" title="Cancel selection" onClick={endSelection}>
        <X size={14} aria-hidden />
      </button>
    </div>
  );
}
