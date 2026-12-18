import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
export { homeDir } from "@tauri-apps/api/path";

export const ptySpawn = (sessionId: string, cwd: string, cols: number, rows: number): Promise<void> =>
  invoke("pty_spawn", { sessionId, cwd, cols, rows });

export const ptyWrite = (sessionId: string, data: string): Promise<void> => invoke("pty_write", { sessionId, data });

export const ptyResize = (sessionId: string, cols: number, rows: number): Promise<void> =>
  invoke("pty_resize", { sessionId, cols, rows });

/** Reports processed output; the backend pauses the session while too much is pending. */
export const ptyAck = (sessionId: string, bytes: number): Promise<void> => invoke("pty_ack", { sessionId, bytes });

export const ptyKill = (sessionId: string): Promise<void> => invoke("pty_kill", { sessionId });

export const onPtyOutput = (sessionId: string, handler: (bytes: Uint8Array) => void): Promise<UnlistenFn> =>
  listen<number[]>(`pty-output:${sessionId}`, (event) => handler(new Uint8Array(event.payload)));

export const onPtyExit = (sessionId: string, handler: () => void): Promise<UnlistenFn> =>
  listen(`pty-exit:${sessionId}`, () => handler());
