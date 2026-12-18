import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GitStatus } from "../lib/tauri";
import { useGitStore } from "./useGitStore";

const { gitStatus } = vi.hoisted(() => ({ gitStatus: vi.fn() }));
vi.mock("../lib/tauri", () => ({ gitStatus }));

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
});
