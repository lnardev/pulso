import { useEffect, useState } from "react";
import { EDITORS } from "../../lib/editors";
import { useAppStore } from "../../store/useAppStore";
import { ExactStatus } from "./ExactStatus";

const FIELD = "mt-1 w-full rounded-md border border-border bg-surface px-2 py-1 text-sm text-fg";

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const { ide, shell, setIde, setShell } = useAppStore();
  const [draft, setDraft] = useState(shell ?? "");
  const commit = (): void => setShell(draft.trim() || null);

  // Listens on the window so Escape still works once focus has left the dialog.
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-label="Settings"
      className="absolute bottom-10 left-2 right-2 z-10 flex flex-col gap-3 rounded-md border border-border bg-bg p-3 text-xs text-muted"
    >
      <label>
        Editor
        <select autoFocus className={FIELD} value={ide ?? ""} onChange={(event) => setIde(event.target.value || null)}>
          <option value="">Default</option>
          {Object.entries(EDITORS).map(([command, name]) => (
            <option key={command} value={command}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Shell
        <input
          type="text"
          className={FIELD}
          placeholder="Default ($SHELL)"
          spellCheck={false}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => event.key === "Enter" && commit()}
        />
      </label>
      <p>The shell applies to new terminals.</p>
      <ExactStatus />
    </div>
  );
}
