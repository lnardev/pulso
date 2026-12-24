import { beforeEach, describe, expect, it, vi } from "vitest";
import { configLoad, configSave, fsReadDir, fsSearchFiles, gitBranches, gitBranch, gitCheckoutBranch, gitDeleteBranch, gitDiff, gitRestoreStash, gitStashed, gitStatus, hooksInstall, hooksInstalled, hooksUninstall, onAgentsChanged, openInIde, onPtyExit, onPtyHistory, onPtyOutput, projectClone, projectCreate, projectFolders, machineSessions, ptyAck, ptyDetach, ptyKill, ptyResize, ptySpawn, ptyWrite } from "./tauri";

const { invoke, listen } = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

describe("PTY IPC contract", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    [() => ptySpawn("s1", "/work", 80, 24, null), "pty_spawn", { sessionId: "s1", cwd: "/work", cols: 80, rows: 24, machine: null }],
    [() => ptyDetach("s1"), "pty_detach", { sessionId: "s1" }],
    [() => machineSessions("leo@nas", null), "machine_sessions", { destination: "leo@nas", port: null }],
    [() => ptyWrite("s1", "ls\n"), "pty_write", { sessionId: "s1", data: "ls\n" }],
    [() => ptyResize("s1", 100, 30), "pty_resize", { sessionId: "s1", cols: 100, rows: 30 }],
    [() => ptyKill("s1"), "pty_kill", { sessionId: "s1" }],
    [() => ptyAck("s1", 4096), "pty_ack", { sessionId: "s1", bytes: 4096 }],
    [() => openInIde("/code/api", "zed"), "open_in_ide", { path: "/code/api", ide: "zed" }],
    [() => fsReadDir("/code/api"), "fs_read_dir", { path: "/code/api" }],
    [() => fsSearchFiles("/code/api", "main"), "fs_search_files", { root: "/code/api", query: "main" }],
    [() => projectFolders("we", ["/code"]), "project_folders", { query: "we", roots: ["/code"] }],
    [() => projectCreate("~/code", "app"), "project_create", { parent: "~/code", name: "app" }],
    [() => projectClone("https://host/o/r.git", "~/code"), "project_clone", { url: "https://host/o/r.git", parent: "~/code" }],
    [() => gitStatus("/code/api"), "git_status", { cwd: "/code/api" }],
    [() => gitDiff("/code/api", "src/a.ts", true), "git_diff", { cwd: "/code/api", filePath: "src/a.ts", staged: true }],
    [() => gitBranches("/code/api"), "git_branches", { cwd: "/code/api" }],
    [() => gitCheckoutBranch("/code/api", "feature/y", true), "git_checkout_branch", { cwd: "/code/api", branch: "feature/y", create: true, leave: false }],
    [() => gitCheckoutBranch("/code/api", "feature/x", false, true), "git_checkout_branch", { cwd: "/code/api", branch: "feature/x", create: false, leave: true }],
    [() => gitBranch("/code/api"), "git_branch", { cwd: "/code/api" }],
    [() => gitStashed("/code/api"), "git_stashed", { cwd: "/code/api" }],
    [() => gitDeleteBranch("/code/api", "feature/x", true), "git_delete_branch", { cwd: "/code/api", branch: "feature/x", force: true }],
    [() => gitRestoreStash("/code/api"), "git_restore_stash", { cwd: "/code/api" }],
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

  it("delivers the history of a remote session as bytes", async () => {
    const received: Uint8Array[] = [];
    await onPtyHistory("s1", (bytes) => received.push(bytes));

    const [event, handler] = listen.mock.calls[0];
    handler({ payload: [108, 115] });

    expect(event).toBe("pty-history:s1");
    expect(received).toEqual([new Uint8Array([108, 115])]);
  });

  it.each([
    [hooksInstalled, "hooks_installed"],
    [hooksInstall, "hooks_install"],
    [hooksUninstall, "hooks_uninstall"],
  ])("invokes a backend command without arguments %#", async (call, command) => {
    await call();
    expect(invoke).toHaveBeenCalledWith(command);
  });

  it("delivers the agent list whenever it changes", async () => {
    const received: unknown[] = [];
    await onAgentsChanged((agents) => received.push(agents));

    const [event, handler] = listen.mock.calls[0];
    handler({ payload: [{ sessionId: "s1", agent: "claude", state: "idle" }] });

    expect(event).toBe("agents-changed");
    expect(received).toEqual([[{ sessionId: "s1", agent: "claude", state: "idle" }]]);
  });

  it("subscribes to the exit event of one session", async () => {
    await onPtyExit("s1", () => {});
    expect(listen.mock.calls[0][0]).toBe("pty-exit:s1");
  });
});

describe("config IPC contract", () => {
  beforeEach(() => vi.clearAllMocks());

  it("loads and saves the whole configuration", async () => {
    const config = { workspaces: [{ id: "w1", name: "api", path: "/code/api", archived: false }], ide: "zed", shell: null };

    await configLoad();
    await configSave(config);

    expect(invoke.mock.calls).toEqual([["config_load"], ["config_save", { config }]]);
  });
});
