import { useEffect, useState } from "react";
import { hooksInstall, hooksInstalled, hooksUninstall } from "../../lib/tauri";

/** Turns Claude Code's status hooks on or off, only when asked. */
export function ExactStatus() {
  const [installed, setInstalled] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    hooksInstalled()
      .then((found) => {
        setInstalled(found);
        setReady(true);
      })
      .catch((failure: unknown) => setError(String(failure)));
  }, []);

  const toggle = async (): Promise<void> => {
    setReady(false);
    setError(null);
    try {
      await (installed ? hooksUninstall() : hooksInstall());
      setInstalled(!installed);
    } catch (failure) {
      setError(String(failure));
    }
    setReady(true);
  };

  return (
    <div className="flex flex-col gap-1 border-t border-border pt-3">
      <p>Claude Code: añade hooks a ~/.claude/settings.json (con copia de seguridad) para saber cuándo espera respuesta. Afecta a las sesiones de Claude que abras después.</p>
      <button type="button" className="rounded-md border border-border px-2 py-1 text-fg hover:bg-hover disabled:opacity-50" disabled={!ready} onClick={() => void toggle()}>
        {installed ? "Desactivar" : "Activar estado exacto"}
      </button>
      {error && (
        <p role="alert" className="break-words text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
