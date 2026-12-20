import { Gift, X } from "lucide-react";
import { useEffect, useState } from "react";
import { updateCheck, updateInstall, updateOpenPage, type Update } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";

const EVERY = 6 * 60 * 60 * 1000;
const BUTTON = "flex-1 rounded-lg px-3 py-1.5 text-sm disabled:opacity-60";

/** The newer release, looked for on opening and then now and again. */
function useUpdate(): Update | null {
  const [update, setUpdate] = useState<Update | null>(null);

  useEffect(() => {
    let current = true;
    const look = async (): Promise<void> => {
      try {
        const found = await updateCheck();
        if (current) setUpdate(found);
      } catch {
        // Offline, or nothing published: there is nothing to tell, and it looks again later.
      }
    };
    void look();
    const timer = window.setInterval(() => void look(), EVERY);
    return () => {
      current = false;
      window.clearInterval(timer);
    };
  }, []);

  return update;
}

function openPage(version: string): void {
  updateOpenPage(version).catch((error: unknown) => {
    useAppStore.getState().setNotice(`Could not open the release page. ${String(error)}`);
  });
}

/** Installing restarts the app, so this only comes back from it when it failed. */
function InstallButton() {
  const [installing, setInstalling] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const install = async (): Promise<void> => {
    setInstalling(true);
    setFailure(null);
    try {
      await updateInstall();
    } catch (error) {
      setFailure(String(error));
      setInstalling(false);
    }
  };

  return (
    <>
      <button type="button" className={`${BUTTON} bg-fg text-bg`} disabled={installing} onClick={() => void install()}>
        {installing ? "Installing…" : "Install & restart"}
      </button>
      {failure && <p role="alert" className="order-last w-full text-xs text-muted">{failure}</p>}
    </>
  );
}

export function UpdateCard() {
  const update = useUpdate();
  const dismissed = useAppStore((state) => state.dismissedUpdate);
  if (!update || update.version === dismissed) return null;
  const { version, installable } = update;

  return (
    <section aria-label="Update available" className="shrink-0 border-t border-border p-3">
      <div className="flex items-center gap-2">
        <Gift size={14} aria-hidden className="shrink-0 text-muted" />
        <h2 className="flex-1 truncate text-sm">Update available</h2>
        <button type="button" className="icon-button" aria-label="Dismiss update" title="Dismiss" onClick={() => useAppStore.getState().dismissUpdate(version)}>
          <X size={14} aria-hidden />
        </button>
      </div>
      <p className="mt-1 text-xs text-muted">v{version} is {installable ? "ready to install." : "ready to download."}</p>
      {installable && <p className="mt-2 text-xs text-muted">Installing restarts Pulso and closes its local terminals. Remote ones keep running.</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={`${BUTTON} border border-border hover:bg-hover`} onClick={() => openPage(version)}>
          What&apos;s new
        </button>
        {installable ? (
          <InstallButton />
        ) : (
          <button type="button" className={`${BUTTON} bg-fg text-bg`} onClick={() => openPage(version)}>
            Download
          </button>
        )}
      </div>
    </section>
  );
}
