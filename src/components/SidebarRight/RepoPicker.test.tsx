import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GitStatus } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";
import { useGitStore } from "../../store/useGitStore";
import { useRepoStatuses } from "./RepoPicker";

const ipc = vi.hoisted(() => ({ gitStatus: vi.fn() }));
vi.mock("../../lib/tauri", () => ipc);

const FOLDERS = ["/code/api", "/code/web"];
const clean: GitStatus = { branch: "main", upstream: null, ahead: 0, behind: 0, prefix: "", files: [] };
const changedOnDisk = (): void => act(() => useAppStore.getState().diskChanged());
const read = (): string[] => ipc.gitStatus.mock.calls.map(([folder]) => folder as string);

describe("useRepoStatuses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useGitStore.setState(useGitStore.getInitialState());
  });

  it("does not read over an unfinished read, and reads once more after it", async () => {
    const answers: (() => void)[] = [];
    ipc.gitStatus.mockImplementation(() => new Promise((resolve) => answers.push(() => resolve(clean))));
    renderHook(() => useRepoStatuses(FOLDERS, null));

    changedOnDisk();
    changedOnDisk();
    changedOnDisk();
    expect(read()).toEqual(FOLDERS);

    await act(async () => answers.splice(0).forEach((answer) => answer()));
    expect(read()).toEqual([...FOLDERS, ...FOLDERS]);
    await act(async () => answers.splice(0).forEach((answer) => answer()));
    expect(read()).toHaveLength(4);
  });

  it("leaves the chosen folder to the Git store once the store holds it", async () => {
    ipc.gitStatus.mockResolvedValue(clean);
    useGitStore.setState({ cwd: "/code/web", status: { ...clean, branch: "feature/web" } });

    const { result } = renderHook(() => useRepoStatuses(FOLDERS, "/code/web"));

    await waitFor(() => expect(result.current["/code/api"]).toEqual(clean));
    expect(read()).toEqual(["/code/api"]);
    expect(result.current["/code/web"]?.branch).toBe("feature/web");
  });
});
