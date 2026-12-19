import { CodeXml } from "lucide-react";
import { type Editor, EDITORS } from "../../lib/editors";
import { useOpenInIde } from "../../lib/useOpenInIde";
import { useAppStore } from "../../store/useAppStore";

/** The choice that keeps files inside the app; not an editor's command. */
const PULSO = "pulso";

/** Where a clicked file opens: inside the app, or in an editor. */
function OpensIn({ editor }: { editor: Editor }) {
  const setIde = useAppStore((state) => state.setIde);
  const setPreferences = useAppStore((state) => state.setPreferences);
  const inPulso = useAppStore((state) => state.preferences.filesInPulso);
  const choose = (choice: string): void => {
    // The last editor is kept, for the folder button and for a file already open.
    if (choice !== PULSO) setIde(choice);
    setPreferences({ filesInPulso: choice === PULSO });
  };

  return (
    <select
      aria-label="Open files in"
      title="Open files in"
      className="rounded-md bg-bg text-xs text-muted"
      value={inPulso ? PULSO : editor}
      onChange={(event) => choose(event.target.value)}
    >
      <option value={PULSO}>Pulso</option>
      {Object.entries(EDITORS).map(([command, name]) => (
        <option key={command} value={command}>
          {name}
        </option>
      ))}
    </select>
  );
}

/** Opens the folder in the editor, and chooses where files open. */
export function IdeButton({ folder }: { folder: string }) {
  const { editor, error, open } = useOpenInIde();
  const label = `Open in ${EDITORS[editor]}`;

  return (
    <div className="flex min-w-0 items-center gap-1">
      {error && (
        <span role="alert" title={error} className="truncate text-xs text-red-400">
          {error}
        </span>
      )}
      <button type="button" className="icon-button" aria-label={label} title={label} onClick={() => void open(folder)}>
        <CodeXml size={16} aria-hidden />
      </button>
      <OpensIn editor={editor} />
    </div>
  );
}
