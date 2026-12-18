import { useState } from "react";
import { projectCreate } from "../../../lib/tauri";
import { INPUT, LocationField, type Opener, TabForm } from "./parts";

export function NewFolderTab({ defaultParent, opener }: { defaultParent: string; opener: Opener }) {
  const [name, setName] = useState("");
  const [parent, setParent] = useState(defaultParent);
  const { busy, error, open } = opener;

  return (
    <TabForm action="Create project" disabled={busy || !name.trim() || !parent.trim()} error={error} onSubmit={() => void open(() => projectCreate(parent, name))}>
      <label className="text-xs text-muted">
        Folder name
        <input autoFocus type="text" spellCheck={false} autoCorrect="off" autoCapitalize="off" className={`mt-1 ${INPUT}`} value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <LocationField value={parent} onChange={setParent} />
    </TabForm>
  );
}
