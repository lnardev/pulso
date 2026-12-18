import { CodeXml } from "lucide-react";
import { EDITORS } from "../../lib/editors";
import { useOpenInIde } from "../../lib/useOpenInIde";
import { useAppStore } from "../../store/useAppStore";

export function IdeButton({ folder }: { folder: string }) {
  const setIde = useAppStore((state) => state.setIde);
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
      <select
        aria-label="Preferred editor"
        className="rounded-md bg-bg text-xs text-muted"
        value={editor}
        onChange={(event) => setIde(event.target.value)}
      >
        {Object.entries(EDITORS).map(([command, name]) => (
          <option key={command} value={command}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );
}
