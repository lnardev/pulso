import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangedFile, GitStatus, Workspace } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";
import { useGitStore } from "../../store/useGitStore";
import { GitButton } from "./GitButton";

const ipc = vi.hoisted(() => ({
  confirmArchive: vi.fn(),
  gitPull: vi.fn(),
  gitPullAndPush: vi.fn(),
  gitPush: vi.fn(),
  gitStatus: vi.fn(),
  gitUpdateFromMain: vi.fn(),
}));
vi.mock("../../lib/tauri", () => ipc);

const workspace: Workspace = { id: "w1", name: "api", path: "/code/api", archived: false };
const changed: ChangedFile = { path: "a", oldPath: null, kind: "modified", staged: null, unstaged: { added: 1, removed: 0 } };
const status = (change: Partial<GitStatus> = {}): GitStatus => ({ branch: "main", upstream: "origin/main", ahead: 0, behind: 0, prefix: "", files: [], ...change });

const button = (name: string) => screen.queryByRole("button", { name });

async function show(current: GitStatus | null = status()): Promise<void> {
  ipc.gitStatus.mockResolvedValue(current);
  await act(async () => {
    render(<GitButton workspace={workspace} />);
  });
}

async function choose(item: string): Promise<void> {
  await userEvent.click(screen.getByRole("button", { name: "Git actions" }));
  await userEvent.click(screen.getByRole("menuitem", { name: item }));
}

describe("GitButton", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useGitStore.setState(useGitStore.getInitialState());
    for (const action of [ipc.gitPull, ipc.gitPullAndPush, ipc.gitPush, ipc.gitUpdateFromMain]) action.mockResolvedValue("");
  });

  it("shows nothing outside a repository", async () => {
    await show(null);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("offers Push when there are commits to send and nothing to commit", async () => {
    ipc.gitPush.mockResolvedValue("main -> main");
    await show(status({ ahead: 2 }));

    await userEvent.click(screen.getByRole("button", { name: "Push" }));

    expect(ipc.gitPush).toHaveBeenCalledWith("/code/api");
    expect(screen.getByRole("status")).toHaveTextContent("main -> main");
    expect(ipc.gitStatus).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["with nothing to send", status()],
    ["with uncommitted changes", status({ ahead: 2, files: [changed] })],
  ])("offers no Push %s", async (_case, current) => {
    await show(current);
    expect(button("Push")).not.toBeInTheDocument();
    expect(button("Git actions")).toBeEnabled();
  });

  it("offers Commit only when there is something to commit", async () => {
    await show(status({ files: [changed] }));
    expect(button("Commit")).toBeEnabled();
  });

  it("offers no Commit on a clean folder", async () => {
    await show();
    expect(button("Commit")).not.toBeInTheDocument();
  });

  it.each([
    ["Pull", ipc.gitPull],
    ["Push", ipc.gitPush],
    ["Pull and push", ipc.gitPullAndPush],
    ["Update from main", ipc.gitUpdateFromMain],
  ])("runs %s from the menu", async (item, action) => {
    await show();

    await choose(item);

    expect(action).toHaveBeenCalledWith("/code/api");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Done");
  });

  it.each([
    ["Commit", status({ files: [changed] })],
    ["Push", status({ ahead: 1 })],
  ])("closes the menu when %s is pressed beside it", async (action, current) => {
    await show(current);
    await userEvent.click(screen.getByRole("button", { name: "Git actions" }));

    await userEvent.click(screen.getByRole("button", { name: action }));

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("is disabled while git is working", async () => {
    ipc.gitPush.mockImplementation(() => new Promise(() => {}));
    await show(status({ ahead: 1 }));

    await userEvent.click(screen.getByRole("button", { name: "Push" }));

    expect(button("Push")).toBeDisabled();
    expect(button("Git actions")).toBeDisabled();
  });

  it("shows the whole error until dismissed", async () => {
    const lines = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`).join("\n");
    ipc.gitPull.mockRejectedValue(lines);
    await show();

    await choose("Pull");

    expect(screen.getByRole("alert")).toHaveTextContent("line 1 ");
    expect(screen.getByRole("alert")).toHaveTextContent("line 12");
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows only the last lines of a long answer, and Escape closes it", async () => {
    ipc.gitPull.mockResolvedValue(Array.from({ length: 12 }, (_, index) => `line ${index + 1}`).join("\n"));
    await show();

    await choose("Pull");

    const lastEight = "line 5\nline 6\nline 7\nline 8\nline 9\nline 10\nline 11\nline 12";
    expect(screen.getByRole("status").textContent).toBe(lastEight);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("archives the workspace, asking first when it has running terminals", async () => {
    useAppStore.setState({ workspaces: [workspace], activeWorkspaceId: "w1" });
    useAppStore.getState().addTab();
    ipc.confirmArchive.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await show();

    await choose("Archive workspace");
    expect(useAppStore.getState().workspaces[0].archived).toBe(false);
    await choose("Archive workspace");

    expect(ipc.confirmArchive).toHaveBeenCalledWith("api");
    expect(useAppStore.getState().workspaces[0].archived).toBe(true);
  });

  it("reads the status again when the window gets focus", async () => {
    await show();
    ipc.gitStatus.mockResolvedValue(status({ ahead: 1 }));

    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });

    expect(button("Push")).toBeInTheDocument();
  });
});
