import { Folder } from "lucide-react";
import { useRef, useState } from "react";
import { fileIcon } from "../../lib/fileIcons";
import { baseName, joinPath } from "../../lib/paths";
import { fsCreateFile, projectCreate } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";

export type EntryKind = "file" | "folder";

interface Props {
  kind: EntryKind;
  folder: string;
  onCreated: (path: string) => void;
  onCancel: () => void;
}

/** The row where a new file or folder of `folder` is named; Enter or leaving it creates it. */
export function NewEntry({ kind, folder, onCreated, onCancel }: Props) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Enter and the blur that follows it must not create twice.
  const busy = useRef(false);
  const { Icon, color } = kind === "file" ? fileIcon(name) : { Icon: Folder, color: "text-muted" };

  const create = async (byKey: boolean): Promise<void> => {
    if (busy.current) return;
    // The backend leaves the spaces around a name out, and the path to open must match.
    const clean = name.trim();
    if (!clean) return onCancel();
    busy.current = true;
    try {
      await (kind === "file" ? fsCreateFile(folder, clean) : projectCreate(folder, clean));
      onCreated(joinPath(folder, clean));
    } catch (failure) {
      busy.current = false;
      if (byKey) return setError(String(failure));
      // Left already, so there is no field to say it under.
      useAppStore.getState().setNotice(`Could not create ${clean}. ${String(failure)}`);
      onCancel();
    }
  };

  return (
    <>
      <div className="flex items-center gap-2.5 px-4 py-0.5">
        <Icon size={14} aria-hidden className={`shrink-0 ${color}`} />
        <input
          autoFocus
          type="text"
          aria-label={`New ${kind} in ${baseName(folder)}`}
          spellCheck={false}
          className="min-w-0 flex-1 rounded-md border border-accent bg-bg px-2 py-0.5 tree-text outline-none"
          value={name}
          onChange={(event) => setName(event.target.value)}
          onBlur={(event) => {
            // Switching to another window leaves the field where the focus is.
            if (document.activeElement === event.target) return;
            if (error) onCancel();
            else void create(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") void create(true);
            if (event.key === "Escape") onCancel();
          }}
        />
      </div>
      {error && (
        <p role="alert" className="break-words px-4 py-1 text-xs text-red-400">
          {error}
        </p>
      )}
    </>
  );
}
