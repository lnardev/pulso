import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import { homeDir, onPtyExit, onPtyOutput, ptyAck, ptyKill, ptyResize, ptySpawn, ptyWrite } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";

const FONT_FAMILY =
  '"JetBrainsMono Nerd Font", "FiraCode Nerd Font", "Hack Nerd Font", "MesloLGS NF", ui-monospace, "SF Mono", Menlo, "DejaVu Sans Mono", monospace';

/** Input, resize and acks can race the session ending; the exit event reports that. */
const ignoreClosedSession = (): void => {};

function loadWebgl(terminal: Terminal): void {
  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => webgl.dispose());
    terminal.loadAddon(webgl);
  } catch {
    // Without WebGL, xterm keeps its DOM renderer.
  }
}

/** Binds one xterm instance to one PTY session inside `container`. */
function startSession(container: HTMLElement, tabId: string, folder: string | null, onError: (message: string) => void) {
  const sessionId = crypto.randomUUID();
  useAppStore.getState().setSession(tabId, sessionId);
  const terminal = new Terminal({
    fontFamily: FONT_FAMILY,
    fontSize: 13,
    cursorBlink: true,
    theme: { background: "#16181d", foreground: "#e6e8ee" },
  });
  const fitAddon = new FitAddon();
  terminal.loadAddon(fitAddon);
  terminal.loadAddon(new WebLinksAddon());
  terminal.open(container);
  loadWebgl(terminal);

  let disposed = false;
  let spawned = false;
  const unlisteners: Array<() => void> = [];

  const resize = (): void => {
    const next = fitAddon.proposeDimensions();
    // A hidden or collapsed container proposes no usable size.
    if (!next || !(next.cols > 0) || !(next.rows > 0)) return;
    fitAddon.fit();
    if (spawned) ptyResize(sessionId, next.cols, next.rows).catch(ignoreClosedSession);
  };

  terminal.onData((data) => void ptyWrite(sessionId, data).catch(ignoreClosedSession));
  terminal.onTitleChange((title) => useAppStore.getState().setTabTitle(tabId, title));

  const write = (bytes: Uint8Array): void =>
    terminal.write(bytes, () => void ptyAck(sessionId, bytes.length).catch(ignoreClosedSession));

  const connect = async (): Promise<void> => {
    unlisteners.push(await onPtyOutput(sessionId, write));
    unlisteners.push(await onPtyExit(sessionId, () => useAppStore.getState().markExited(tabId)));
    const cwd = folder ?? (await homeDir());
    if (disposed) return;
    resize();
    const { cols, rows } = terminal;
    await ptySpawn(sessionId, cwd, cols, rows).catch((error: unknown) => {
      // The tab of a disposed view may already be showing another session.
      if (!disposed) useAppStore.getState().markExited(tabId);
      throw error;
    });
    spawned = true;
    if (disposed) await ptyKill(sessionId);
    else if (terminal.cols !== cols || terminal.rows !== rows) await ptyResize(sessionId, terminal.cols, terminal.rows);
  };
  connect()
    .catch((error: unknown) => {
      if (!disposed) onError(String(error));
    })
    .finally(() => {
      if (disposed) unlisteners.splice(0).forEach((unlisten) => unlisten());
    });

  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(resize);
  });
  observer.observe(container);

  return {
    focus: () => terminal.focus(),
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      unlisteners.splice(0).forEach((unlisten) => unlisten());
      if (spawned) ptyKill(sessionId).catch(ignoreClosedSession);
      terminal.dispose();
    },
  };
}

export function XtermView({ tabId, cwd, active }: { tabId: string; cwd: string | null; active: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  // Only the folder at creation matters; a later change must not restart the shell.
  const folderRef = useRef(cwd);
  const sessionRef = useRef<ReturnType<typeof startSession>>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const session = startSession(containerRef.current, tabId, folderRef.current, setError);
    sessionRef.current = session;
    return session.dispose;
  }, [tabId]);

  useEffect(() => {
    if (active) sessionRef.current?.focus();
  }, [active]);

  return (
    <div className={active ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
      {error && (
        <p role="alert" className="select-text px-3 py-2 text-sm text-red-400">
          Could not start the terminal: {error}
        </p>
      )}
      <div ref={containerRef} className="min-h-0 flex-1 overflow-hidden pl-2" />
    </div>
  );
}
