import { CodeXml } from "lucide-react";
import { useState } from "react";
import { DEFAULT_EDITOR, EDITORS, isEditor } from "../../lib/editors";
import { openInIde } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";

export function IdeButton({ folder }: { folder: string }) {
  const preferred = useAppStore((state) => state.ide);
  const setIde = useAppStore((state) => state.setIde);
  const [error, setError] = useState<string | null>(null);
  const editor = isEditor(preferred) ? preferred : DEFAULT_EDITOR;
  const label = `Open in ${EDITORS[editor]}`;

  const open = async (): Promise<void> => {
    setError(null);
    try {
      await openInIde(folder, editor);
    } catch (failure) {
      setError(String(failure));
    }
  };

  return (
    <div className="flex min-w-0 items-center gap-1">
      {error && (
        <span role="alert" title={error} className="truncate text-xs text-red-400">
          {error}
        </span>
      )}
      <button type="button" className="icon-button" aria-label={label} title={label} onClick={() => void open()}>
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
