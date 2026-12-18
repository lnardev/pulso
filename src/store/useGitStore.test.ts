import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GitStatus } from "../lib/tauri";
import { useGitStore } from "./useGitStore";

const { gitStatus, gitCheckoutBranch } = vi.hoisted(() => ({ gitStatus: vi.fn(), gitCheckoutBranch: vi.fn() }));
vi.mock("../lib/tauri", () => ({ gitStatus, gitCheckoutBranch }));

const on = (branch: string): GitStatus => ({ branch, upstream: null, ahead: 0, behind: 0, files: [] });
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

    const first = state().switchBranch("/code/api", "topic", false);
    await state().switchBranch("/code/api", "other", false);
    expect(state().switches["/code/api"]).toEqual({ running: true, error: null });
    gitStatus.mockResolvedValue(on("topic"));
    finish();
    await first;

    expect(gitCheckoutBranch.mock.calls).toEqual([["/code/api", "topic", false]]);
    expect(state().switches["/code/api"]).toEqual({ running: false, error: null });
    expect(state().status?.branch).toBe("topic");
  });

  it("leaves the status of another folder alone when a switch ends late", async () => {
    let finish = () => {};
    gitCheckoutBranch.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    gitStatus.mockResolvedValue(on("main"));
    await state().refresh("/code/api");
    const late = state().switchBranch("/code/api", "topic", false);

    await state().refresh("/code/web");
    finish();
    await late;

    expect(state().cwd).toBe("/code/web");
    expect(gitStatus).toHaveBeenCalledTimes(2);
  });

  it("keeps why a switch failed until it is dismissed", async () => {
    gitCheckoutBranch.mockRejectedValue("would be overwritten");
    await state().switchBranch("/code/api", "topic", false);
    expect(state().switches["/code/api"]).toEqual({ running: false, error: "would be overwritten" });

    state().dismissSwitchError("/code/api");
    expect(state().switches["/code/api"].error).toBeNull();
  });
});
