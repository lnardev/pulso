import { beforeEach, describe, expect, it, vi } from "vitest";
import { onPtyExit, onPtyOutput, ptyAck, ptyKill, ptyResize, ptySpawn, ptyWrite } from "./tauri";

const { invoke, listen } = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

describe("PTY IPC contract", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    [() => ptySpawn("s1", "/work", 80, 24), "pty_spawn", { sessionId: "s1", cwd: "/work", cols: 80, rows: 24 }],
    [() => ptyWrite("s1", "ls\n"), "pty_write", { sessionId: "s1", data: "ls\n" }],
    [() => ptyResize("s1", 100, 30), "pty_resize", { sessionId: "s1", cols: 100, rows: 30 }],
    [() => ptyKill("s1"), "pty_kill", { sessionId: "s1" }],
    [() => ptyAck("s1", 4096), "pty_ack", { sessionId: "s1", bytes: 4096 }],
  ])("invokes the backend command %#", async (call, command, args) => {
    await call();
    expect(invoke).toHaveBeenCalledWith(command, args);
  });

  it("delivers output events as bytes", async () => {
    const received: Uint8Array[] = [];
    await onPtyOutput("s1", (bytes) => received.push(bytes));

    const [event, handler] = listen.mock.calls[0];
    handler({ payload: [226, 148, 128] });

    expect(event).toBe("pty-output:s1");
    expect(received).toEqual([new Uint8Array([226, 148, 128])]);
  });

  it("subscribes to the exit event of one session", async () => {
    await onPtyExit("s1", () => {});
    expect(listen.mock.calls[0][0]).toBe("pty-exit:s1");
  });
});
