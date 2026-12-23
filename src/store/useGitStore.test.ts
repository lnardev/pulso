import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GitStatus } from "../lib/tauri";
import { isBusy, useGitStore } from "./useGitStore";

const { gitStatus, gitCheckoutBranch } = vi.hoisted(() => ({ gitStatus: vi.fn(), gitCheckoutBranch: vi.fn() }));
vi.mock("../lib/tauri", () => ({ gitStatus, gitCheckoutBranch }));

const on = (branch: string): GitStatus => ({ branch, upstream: null, ahead: 0, behind: 0, prefix: "", files: [] });
const state = () => useGitStore.getState();

describe("useGitStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useGitStore.setState(useGitStore.getInitialState());
  });

  it("keeps the status of the folder, or null outside a repository", async () => {
    gitStatus.mockResolvedValueOnce(on("main")).mockResolvedValueOnce(null);
    await state().refresh("/code/api");
    expect(state()).toMatchObject({ cwd: "/code/api", status: on("main"), error: null });

    await state().refresh("/tmp/plain");
    expect(state().status).toBeNull();
  });

  it("forgets the old folder while the new one loads, and ignores a late answer", async () => {
    const answers: Array<(status: GitStatus) => void> = [];
    gitStatus.mockImplementation(() => new Promise<GitStatus>((resolve) => answers.push(resolve)));

    const first = state().refresh("/code/api");
    const second = state().refresh("/code/web");
    expect(state().status).toBeUndefined();
    answers[1](on("web-branch"));
    answers[0](on("api-branch"));
    await Promise.all([first, second]);

    expect(state().status?.branch).toBe("web-branch");
  });

  it("says why the status could not be read", async () => {
    gitStatus.mockRejectedValueOnce("cannot run git");
    await state().refresh("/code/api");
    expect(state().error).toBe("cannot run git");
  });

  it("switches one branch at a time per folder, then reads the repository again", async () => {
    let finish = () => {};
    gitCheckoutBranch.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    gitStatus.mockResolvedValue(on("main"));
    await state().refresh("/code/api");

    const first = state().switchBranch("/code/api", "topic", false, false);
    await state().switchBranch("/code/api", "other", false, false);
    expect(state().switches["/code/api"]).toEqual({ running: true, error: null });
    gitStatus.mockResolvedValue(on("topic"));
    finish();
    await first;

    expect(gitCheckoutBranch.mock.calls).toEqual([["/code/api", "topic", false, false]]);
    expect(state().switches["/code/api"]).toEqual({ running: false, error: null });
    expect(state().status?.branch).toBe("topic");
  });

  it("leaves the status of another folder alone when a switch ends late", async () => {
    let finish = () => {};
    gitCheckoutBranch.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    gitStatus.mockResolvedValue(on("main"));
    await state().refresh("/code/api");
    const late = state().switchBranch("/code/api", "topic", false, false);

    await state().refresh("/code/web");
    finish();
    await late;

    expect(state().cwd).toBe("/code/web");
    expect(gitStatus).toHaveBeenCalledTimes(2);
  });

  it("keeps why a switch failed until it is dismissed", async () => {
    gitCheckoutBranch.mockRejectedValue("would be overwritten");
    await state().switchBranch("/code/api", "topic", false, false);
    expect(state().switches["/code/api"]).toEqual({ running: false, error: "would be overwritten" });

    state().dismissSwitchError("/code/api");
    expect(state().switches["/code/api"].error).toBeNull();
  });

  it("runs one action at a time in a folder and keeps what git answered", async () => {
    gitStatus.mockResolvedValue(on("main"));
    let finish: (output: string) => void = () => {};
    const action = vi.fn(() => new Promise<string>((resolve) => (finish = resolve)));
    await state().refresh("/code/api");
    gitStatus.mockClear();

    const first = state().run("/code/api", action);
    expect(await state().run("/code/api", action)).toBe(false);
    await state().switchBranch("/code/api", "other", false, false);
    expect(state().runs["/code/api"]).toEqual({ running: true, output: null, error: null });
    finish("done");

    expect(await first).toBe(true);
    expect(action).toHaveBeenCalledTimes(1);
    expect(gitCheckoutBranch).not.toHaveBeenCalled();
    expect(state().runs["/code/api"]).toEqual({ running: false, output: "done", error: null });
    expect(gitStatus).toHaveBeenCalledWith("/code/api");
  });

  it("keeps the folder busy until the status is read again", async () => {
    gitStatus.mockResolvedValueOnce(on("main"));
    await state().refresh("/code/api");
    let read: () => void = () => {};
    gitStatus.mockImplementationOnce(() => new Promise((resolve) => (read = () => resolve(on("main")))));

    const done = state().run("/code/api", async () => "ok");
    await vi.waitFor(() => expect(gitStatus).toHaveBeenCalledTimes(2));
    expect(isBusy(state(), "/code/api")).toBe(true);
    read();

    expect(await done).toBe(true);
    expect(isBusy(state(), "/code/api")).toBe(false);
  });

  it("reports a failed action, reads the status again and can forget the answer", async () => {
    gitStatus.mockResolvedValue(on("main"));
    await state().refresh("/code/api");
    gitStatus.mockClear();

    expect(await state().run("/code/api", () => Promise.reject("rejected"))).toBe(false);
    expect(state().runs["/code/api"]).toEqual({ running: false, output: null, error: "rejected" });
    expect(gitStatus).toHaveBeenCalledTimes(1);

    state().dismissRun("/code/api");
    expect(state().runs["/code/api"]).toBeUndefined();
  });

  it("starts no action while a branch is being switched", async () => {
    gitCheckoutBranch.mockImplementation(() => new Promise(() => {}));
    void state().switchBranch("/code/api", "other", false, false);
    const action = vi.fn(async () => "");

    expect(await state().run("/code/api", action)).toBe(false);

    expect(action).not.toHaveBeenCalled();
  });

  it("keeps an action's answer with its folder when another one is shown meanwhile", async () => {
    gitStatus.mockResolvedValue(on("main"));
    await state().refresh("/code/api");
    let finish = (_output: string): void => {};
    const running = state().run("/code/api", () => new Promise<string>((resolve) => (finish = resolve)));

    await state().refresh("/code/web");
    finish("pushed");
    await running;

    expect(state().runs["/code/api"]?.output).toBe("pushed");
    expect(state().runs["/code/web"]).toBeUndefined();
    expect(state().cwd).toBe("/code/web");
  });
});
