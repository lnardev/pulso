import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../store/useAppStore";
import { useGitStore } from "../store/useGitStore";
import { useWorkspaceWatch } from "./useWorkspaceWatch";

const ipc = vi.hoisted(() => ({
  watchWorkspace: vi.fn(async (_paths: string[]) => {}),
  onFsChanged: vi.fn(),
  gitStatus: vi.fn(),
}));
vi.mock("./tauri", () => ipc);

const listeners = new Set<(root: string) => void>();
const changed = (root: string): void => act(() => listeners.forEach((listener) => listener(root)));
const workspace = (id: string) => ({ id, name: id, path: `/code/${id}`, archived: false });
const open = (id: string | null): void => act(() => useAppStore.setState({ activeWorkspaceId: id }));

describe("useWorkspaceWatch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listeners.clear();
    useAppStore.setState(useAppStore.getInitialState());
    useGitStore.setState(useGitStore.getInitialState());
    useAppStore.setState({ workspaces: [workspace("api"), workspace("web")], activeWorkspaceId: "api" });
    ipc.watchWorkspace.mockImplementation(async () => {});
    ipc.gitStatus.mockResolvedValue(null);
    ipc.onFsChanged.mockImplementation(async (listener: (root: string) => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    });
  });

  it("watches the project in front, and nothing in Home", async () => {
    renderHook(useWorkspaceWatch);
    await waitFor(() => expect(ipc.watchWorkspace).toHaveBeenLastCalledWith(["/code/api"]));

    open(null);

    await waitFor(() => expect(ipc.watchWorkspace).toHaveBeenLastCalledWith([]));
    await waitFor(() => expect(listeners.size).toBe(0));
  });

  it("asks in order, so quick switches leave the last project watched", async () => {
    let finish = (): void => {};
    ipc.watchWorkspace.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    renderHook(useWorkspaceWatch);
    await waitFor(() => expect(ipc.watchWorkspace).toHaveBeenCalledTimes(1));

    open("web");
    open("api");
    open("web");
    expect(ipc.watchWorkspace).toHaveBeenCalledTimes(1);
    finish();

    await waitFor(() => expect(ipc.watchWorkspace).toHaveBeenCalledTimes(4));
    expect(ipc.watchWorkspace).toHaveBeenLastCalledWith(["/code/web"]);
  });

  it("reads git and the open folders again when the project in front changes on disk", async () => {
    renderHook(useWorkspaceWatch);
    await waitFor(() => expect(ipc.watchWorkspace).toHaveBeenCalled());

    changed("/code/web");
    expect(ipc.gitStatus).not.toHaveBeenCalled();
    changed("/code/api");

    expect(ipc.gitStatus).toHaveBeenCalledWith("/code/api");
    expect(useAppStore.getState().diskVersion).toBe(1);
  });

  it("reads git once more, not over itself, when changes come while it is reading", async () => {
    const answers: (() => void)[] = [];
    ipc.gitStatus.mockImplementation(() => new Promise((resolve) => answers.push(() => resolve(null))));
    renderHook(useWorkspaceWatch);
    await waitFor(() => expect(ipc.watchWorkspace).toHaveBeenCalled());

    changed("/code/api");
    changed("/code/api");
    changed("/code/api");
    expect(ipc.gitStatus).toHaveBeenCalledTimes(1);

    await act(async () => answers[0]?.());
    expect(ipc.gitStatus).toHaveBeenCalledTimes(2);
    await act(async () => answers[1]?.());
    expect(ipc.gitStatus).toHaveBeenCalledTimes(2);
  });

  it("goes on without automatic refresh when the folder cannot be watched", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    ipc.watchWorkspace.mockRejectedValueOnce("too many files to watch");
    renderHook(useWorkspaceWatch);
    await waitFor(() => expect(warn).toHaveBeenCalled());

    open("web");

    await waitFor(() => expect(ipc.watchWorkspace).toHaveBeenLastCalledWith(["/code/web"]));
    warn.mockRestore();
  });

  it("watches every folder of the project, and reads git again only for its own", async () => {
    useAppStore.setState({ workspaces: [{ ...workspace("api"), folders: ["/code/front"] }] });
    renderHook(useWorkspaceWatch);
    await waitFor(() => expect(ipc.watchWorkspace).toHaveBeenLastCalledWith(["/code/api", "/code/front"]));

    changed("/code/front");
    expect(useAppStore.getState().diskVersion).toBe(1);
    expect(ipc.gitStatus).not.toHaveBeenCalled();

    act(() => useAppStore.getState().removeFolder("api", "/code/front"));
    await waitFor(() => expect(ipc.watchWorkspace).toHaveBeenLastCalledWith(["/code/api"]));
    changed("/code/front");
    expect(useAppStore.getState().diskVersion).toBe(1);
  });

  it("reads git for the repository that was chosen", async () => {
    useAppStore.setState({ workspaces: [{ ...workspace("api"), folders: ["/code/front"] }] });
    renderHook(useWorkspaceWatch);
    await waitFor(() => expect(ipc.watchWorkspace).toHaveBeenCalled());

    act(() => useAppStore.getState().selectRepo("api", "/code/front"));
    changed("/code/api");
    expect(ipc.gitStatus).not.toHaveBeenCalled();
    changed("/code/front");

    await waitFor(() => expect(ipc.gitStatus).toHaveBeenCalledWith("/code/front"));
  });
});
