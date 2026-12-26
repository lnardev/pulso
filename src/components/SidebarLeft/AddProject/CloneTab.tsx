import { useState } from "react";
import { projectClone } from "../../../lib/tauri";
import { INPUT, LocationField, type Opener, TabForm } from "./parts";

function UrlField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="text-xs text-muted">
      Repository URL
      <input
        autoFocus
        type="text"
        placeholder="https://… or git@github.com:owner/repository.git"
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        className={`mt-1 ${INPUT}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

export function CloneTab({ defaultParent, opener }: { defaultParent: string; opener: Opener }) {
  const [url, setUrl] = useState("");
  const [parent, setParent] = useState(defaultParent);
  const { busy, error, open } = opener;

  return (
    <TabForm
      action={busy ? "Cloning…" : "Clone project"}
      disabled={busy || !url.trim() || !parent.trim()}
      error={error}
      onSubmit={() => void open(() => projectClone(url, parent))}
    >
      <UrlField value={url} onChange={setUrl} />
      <LocationField value={parent} onChange={setParent} />
      <p className="text-xs text-muted">A private repository needs its access set up in git already: no password is asked for here.</p>
    </TabForm>
  );
}
