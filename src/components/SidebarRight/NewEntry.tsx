import { useState } from "react";
import { fsCreateFile, projectCreate } from "../../lib/tauri";
import { baseName } from "../../lib/paths";

export type EntryKind = "file" | "folder";

interface Props {
  kind: EntryKind;
  folder: string;
  onCreated: () => void;
  onCancel: () => void;
}

/** The name of a new file or folder of `folder`; Enter creates it. */
export function NewEntry({ kind, folder, onCreated, onCancel }: Props) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const label = `New ${kind} in ${baseName(folder)}`;

  const create = async (): Promise<void> => {
    if (!name.trim()) return onCancel();
    try {
      await (kind === "file" ? fsCreateFile(folder, name) : projectCreate(folder, name));
      onCreated();
    } catch (failure) {
      setError(String(failure));
    }
  };

  return (
    <div className="px-3 pb-1">
      <input
        autoFocus
        type="text"
        aria-label={label}
        placeholder={label}
        spellCheck={false}
        className="w-full rounded-md border border-border bg-bg px-2 py-1 text-sm"
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") void create();
          if (event.key === "Escape") onCancel();
        }}
      />
      {error && (
        <p role="alert" className="break-words py-1 text-xs text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
