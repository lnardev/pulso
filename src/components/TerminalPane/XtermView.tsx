import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { type ITerminalOptions, Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { homeDir, type Machine, ptyAck, ptyDetach, ptyKill, ptyResize, ptySpawn, ptyWrite, type PtyLink } from "../../lib/tauri";
import { optionKeyHandler } from "../../lib/optionKey";
import { terminalOptions } from "../../lib/themes";
import { useTheme } from "../../lib/useAppearance";
import { useAppStore } from "../../store/useAppStore";

/** Input, resize and acks can race the session ending; the exit event reports that. */
const ignoreClosedSession = (): void => {};

function loadWebgl(terminal: Terminal): WebglAddon | null {
  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => webgl.dispose());
    terminal.loadAddon(webgl);
    return webgl;
  } catch {
    // Without WebGL, xterm keeps its DOM renderer.
    return null;
  }
}

/** Processed output is reported in one call per this many bytes, well under the backend's low mark. */
const ACK_AFTER = 32 * 1024;
/** Clears the screen and its scrollback, in turn with what is being written. */
const RESET_TERMINAL = "\x1bc";

/** The session a tab shows and where it runs. A tab taken up from a machine comes with its session. */
function sessionOf(tabId: string): { sessionId: string; machine: Machine | null; resume: boolean } {
  const { tabs, machines, setSession } = useAppStore.getState();
  const tab = tabs.find((entry) => entry.id === tabId);
  const sessionId = tab?.sessionId ?? crypto.randomUUID();
  setSession(tabId, sessionId);
  return { sessionId, machine: machines.find((entry) => entry.id === tab?.workspaceId) ?? null, resume: tab?.resumed ?? false };
}

/** Closing a tab ends its session; disconnecting or removing its machine only lets go of it. */
function release(sessionId: string): Promise<void> {
  return useAppStore.getState().released.has(sessionId) ? ptyDetach(sessionId) : ptyKill(sessionId);
}

/** Binds one xterm instance to one PTY session inside `container`. */
function startSession(container: HTMLElement, tabId: string, folder: string | null, onError: (message: string) => void) {
  const { sessionId, machine, resume: resumed } = sessionOf(tabId);
  const terminal = new Terminal({ cursorBlink: true });
  const fitAddon = new FitAddon();
  terminal.loadAddon(fitAddon);
  terminal.loadAddon(new WebLinksAddon());
  terminal.open(container);
  terminal.attachCustomKeyEventHandler(optionKeyHandler(terminal));
  let webgl: WebglAddon | null = null;

  let disposed = false;
  let spawned = false;
  let fitted = false;

  const resize = (): void => {
    const next = fitAddon.proposeDimensions();
    // A hidden or collapsed container proposes no usable size.
    if (!next || !(next.cols > 0) || !(next.rows > 0)) return;
    fitAddon.fit();
    fitted = true;
    if (spawned) ptyResize(sessionId, next.cols, next.rows).catch(ignoreClosedSession);
  };

  // While history replays, what the terminal answers to it must not be typed.
  let replaying = false;
  terminal.onData((data) => {
    if (!replaying) ptyWrite(sessionId, data).catch(ignoreClosedSession);
  });

  let unacked = 0;
  const replay = (bytes: Uint8Array): void => {
    if (disposed) return;
    // A new attachment starts counting from nothing.
    unacked = 0;
    terminal.write(RESET_TERMINAL, () => (replaying = true));
    terminal.write(bytes, () => (replaying = false));
  };

  const processed = (length: number): void => {
    unacked += length;
    if (unacked < ACK_AFTER) return;
    ptyAck(sessionId, unacked).catch(ignoreClosedSession);
    unacked = 0;
  };
  const write = (bytes: Uint8Array): void => {
    if (!disposed) terminal.write(bytes, () => processed(bytes.length));
  };

  const connect = async (): Promise<void> => {
    // Always yields, so that a view closed at once starts nothing.
    const cwd = await (machine ? "" : (folder ?? homeDir()));
    if (disposed) return;
    resize();
    // One taken up off screen keeps its size there until it is shown.
    const unsized = resumed && !fitted;
    const { cols, rows } = unsized ? { cols: 0, rows: 0 } : terminal;
    const target = machine && { destination: machine.destination, port: machine.port, resume: resumed };
    // The tab of a disposed view may already be showing another session.
    await ptySpawn(sessionId, cwd, cols, rows, target, {
      output: write,
      history: replay,
      exit: () => {
        if (!disposed) useAppStore.getState().markExited(tabId);
      },
      link: (link) => {
        if (!disposed) useAppStore.getState().setLink(tabId, link);
      },
    }).catch((error: unknown) => {
      if (!disposed) useAppStore.getState().markExited(tabId);
      throw error;
    });
    spawned = true;
    if (disposed) return release(sessionId);
    const command = useAppStore.getState().takeStartInput(tabId);
    if (command !== undefined) await ptyWrite(sessionId, `${command}\r`).catch(ignoreClosedSession);
    if ((!unsized || fitted) && (terminal.cols !== cols || terminal.rows !== rows)) await ptyResize(sessionId, terminal.cols, terminal.rows);
  };
  connect().catch((error: unknown) => {
    if (!disposed) onError(String(error));
  });

  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(resize);
  });
  observer.observe(container);

  return {
    focus: () => terminal.focus(),
    blur: () => terminal.blur(),
    // Only a terminal on screen is worth the memory of drawing with the graphics card.
    accelerate: (on: boolean) => {
      if (on) webgl ??= loadWebgl(terminal);
      else {
        webgl?.dispose();
        webgl = null;
      }
    },
    restyle: (options: ITerminalOptions) => {
      terminal.options = options;
      // Another font changes how many cells fit.
      resize();
    },
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      if (spawned) release(sessionId).catch(ignoreClosedSession);
      terminal.dispose();
    },
  };
}

/** What is wrong with the connection of a remote terminal, if anything. */
function LinkNotice({ link }: { link: PtyLink | undefined }) {
  if (!link || link.state === "connected") return null;
  const lost = link.state === "reconnecting";
  return (
    <p role={lost ? "status" : "alert"} className={`select-text px-3 py-1 text-xs ${lost ? "text-amber-600" : "text-red-400"}`}>
      {lost ? "Reconnecting…" : "Disconnected."} {link.reason}
    </p>
  );
}

interface Props {
  tabId: string;
  cwd: string | null;
  /** Whether it takes the keyboard. */
  active: boolean;
  /** Whether it is on screen, as the front one of a pane without the focus is. */
  visible?: boolean;
}

export function XtermView({ tabId, cwd, active, visible = active }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  // Only the folder at creation matters; a later change must not restart the shell.
  const folderRef = useRef(cwd);
  const sessionRef = useRef<ReturnType<typeof startSession>>(null);
  const [error, setError] = useState<string | null>(null);
  const appearance = useAppStore((state) => state.appearance);
  const theme = useTheme();
  const link = useAppStore((state) => state.links[tabId]);
  const options = useMemo(() => terminalOptions(appearance, theme), [appearance, theme]);

  useEffect(() => {
    if (!containerRef.current) return;
    const session = startSession(containerRef.current, tabId, folderRef.current, setError);
    sessionRef.current = session;
    return session.dispose;
  }, [tabId]);

  // After the session is created, so it also styles a new terminal.
  useEffect(() => sessionRef.current?.restyle(options), [options, tabId]);

  useEffect(() => sessionRef.current?.accelerate(visible), [visible, tabId]);

  useEffect(() => {
    // Behind a file or another tab it must not go on reading what is typed.
    if (active) sessionRef.current?.focus();
    else sessionRef.current?.blur();
  }, [active]);

  return (
    <div className={visible ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
      {error && (
        <p role="alert" className="select-text px-3 py-2 text-sm text-red-400">
          Could not start the terminal: {error}
        </p>
      )}
      <LinkNotice link={link} />
      <div ref={containerRef} className="min-h-0 flex-1 overflow-hidden pl-2" />
    </div>
  );
}
