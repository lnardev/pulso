import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { DeleteWorktreeDialog } from "./DeleteWorktreeDialog";

const ipc = vi.hoisted(() => ({ gitWorktreeContains: vi.fn(), gitWorktreeInspect: vi.fn(), gitWorktreeRemove: vi.fn(), ptyEnd: vi.fn() }));
vi.mock("../../lib/tauri", () => ipc);

const onClose = vi.fn();
const FOLDER = "/code/api.worktrees/fix";
const leftovers = (more: object = {}) => ({ root: FOLDER, branch: "fix", changes: [], ignored: [], refusal: null, ...more });
const button = (name: string) => screen.findByRole("button", { name });
const dialog = () => screen.getByRole("dialog");
const state = () => useAppStore.getState();
const paths = () => state().workspaces.map((workspace) => workspace.path);

async function open(shown: string = FOLDER) {
  const user = userEvent.setup();
  state().addWorkspace("/code/api");
  state().addWorkspace(`${FOLDER}/app`, state().workspaces[0]!.id);
  state().addTab();
  render(<DeleteWorktreeDialog workspace={state().workspaces[1]!} onClose={onClose} />);
  await screen.findByText(shown);
  return user;
}

describe("delete worktree", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    ipc.gitWorktreeInspect.mockResolvedValue(leftovers());
    ipc.gitWorktreeRemove.mockResolvedValue(undefined);
    ipc.ptyEnd.mockResolvedValue(undefined);
    ipc.gitWorktreeContains.mockImplementation(async (root: string, paths: string[]) => paths.map((path) => path === root || path.startsWith(`${root}/`)));
  });

  it("names what goes and what stays, with the keyboard on Cancel", async () => {
    ipc.gitWorktreeInspect.mockResolvedValue(leftovers({ ignored: [".env", "node_modules/"] }));
    await open();

    expect(dialog()).toHaveTextContent(".env");
    expect(dialog()).toHaveTextContent("node_modules/");
    expect(dialog()).toHaveTextContent("The branch fix is kept");
    expect(dialog()).toHaveTextContent("terminals");
    expect(await button("Cancel")).toHaveFocus();
  });

  it("says which processes are not looked for", async () => {
    await open();

    expect(dialog()).toHaveTextContent("detached from its terminal");
    expect(dialog()).toHaveTextContent("a shell that had already ended, is not detected");
  });

  it("says on Windows that only the shell is waited for", async () => {
    const agent = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Windows NT 10.0");
    await open();

    expect(dialog()).toHaveTextContent("only the shell itself is waited for");
    expect(dialog()).not.toHaveTextContent("detached from its terminal");
    agent.mockRestore();
  });

  it("closes its terminals, deletes it and takes its workspace off the list", async () => {
    const user = await open();

    await user.click(await button("Delete"));

    expect(ipc.gitWorktreeRemove).toHaveBeenCalledWith(`${FOLDER}/app`, false);
    expect(paths()).toEqual(["/code/api"]);
    expect(state().tabs).toEqual([]);
    expect(onClose).toHaveBeenCalled();
  });

  it("asks again before losing changes", async () => {
    ipc.gitWorktreeInspect.mockResolvedValue(leftovers({ changes: ["a", "notes/one", "vendor/ (a git repository)"] }));
    const user = await open();

    await user.click(await button("Delete"));

    expect(ipc.gitWorktreeRemove).not.toHaveBeenCalled();
    expect(state().tabs).toHaveLength(1);
    expect(dialog()).toHaveTextContent("3 paths with uncommitted changes");
    expect(dialog()).toHaveTextContent("vendor/ (a git repository)");
    expect(await button("Cancel")).toHaveFocus();
    await user.click(await button("Delete anyway"));
    expect(ipc.gitWorktreeRemove).toHaveBeenCalledWith(`${FOLDER}/app`, true);
  });

  it("asks when changes turned up after it was opened", async () => {
    const user = await open();
    ipc.gitWorktreeInspect.mockResolvedValue(leftovers({ changes: ["a"] }));

    await user.click(await button("Delete"));

    expect(ipc.gitWorktreeRemove).not.toHaveBeenCalled();
    expect(await button("Delete anyway")).toBeInTheDocument();
  });

  it("shows an ignored file that turned up before deleting it", async () => {
    const user = await open();
    ipc.gitWorktreeInspect.mockResolvedValue(leftovers({ ignored: [".env"] }));

    await user.click(await button("Delete"));

    expect(ipc.gitWorktreeRemove).not.toHaveBeenCalled();
    expect(dialog()).toHaveTextContent(".env");
    await user.click(await button("Delete"));
    expect(ipc.gitWorktreeRemove).toHaveBeenCalledWith(`${FOLDER}/app`, false);
  });

  it("asks again when there is more to lose than it had said", async () => {
    ipc.gitWorktreeInspect.mockResolvedValue(leftovers({ changes: ["a"] }));
    const user = await open();
    await user.click(await button("Delete"));
    ipc.gitWorktreeInspect.mockResolvedValue(leftovers({ changes: ["a", "b"] }));

    await user.click(await button("Delete anyway"));

    expect(ipc.gitWorktreeRemove).not.toHaveBeenCalled();
    expect(dialog()).toHaveTextContent("2 paths with uncommitted changes");
    expect(await button("Cancel")).toHaveFocus();
  });

  it("ends its terminals before deleting, and looks again once they are gone", async () => {
    const order: string[] = [];
    ipc.ptyEnd.mockImplementation(async () => void order.push("kill"));
    ipc.gitWorktreeRemove.mockImplementation(async () => void order.push("remove"));
    const user = await open();
    state().setSession(state().tabs[0]!.id, "s1");
    ipc.gitWorktreeInspect.mockImplementation(async () => (order.push("look"), leftovers()));

    await user.click(await button("Delete"));

    expect(ipc.ptyEnd).toHaveBeenCalledWith("s1");
    expect(order).toEqual(["look", "kill", "look", "remove"]);
  });

  it("does not delete what the terminals wrote while ending", async () => {
    const user = await open();
    state().setSession(state().tabs[0]!.id, "s1");
    ipc.ptyEnd.mockImplementation(async () => void ipc.gitWorktreeInspect.mockResolvedValue(leftovers({ changes: ["late"] })));

    await user.click(await button("Delete"));

    expect(ipc.gitWorktreeRemove).not.toHaveBeenCalled();
    expect(await button("Delete anyway")).toBeInTheDocument();
    expect(dialog()).toHaveTextContent("Its terminals have been closed");
  });

  it("deletes nothing while a process will not end", async () => {
    ipc.ptyEnd.mockRejectedValue("some processes of the terminal are still running");
    const user = await open();
    state().setSession(state().tabs[0]!.id, "s1");

    await user.click(await button("Delete"));

    expect(await screen.findByRole("alert")).toHaveTextContent("still running");
    expect(ipc.gitWorktreeRemove).not.toHaveBeenCalled();
    expect(state().tabs).toHaveLength(1);
  });

  it("takes along what leads into the folder by another name, asked while it still exists", async () => {
    const order: string[] = [];
    ipc.gitWorktreeContains.mockImplementation(async (_root: string, paths: string[]) => (order.push("contains"), paths.map((path) => path.startsWith("/link"))));
    ipc.gitWorktreeRemove.mockImplementation(async () => void order.push("remove"));
    const user = await open();
    state().addWorkspace("/code/web");
    const web = state().activeWorkspaceId!;
    state().addFolder(web, "/link/docs");
    state().addWorkspace("/link/app");
    state().addTab();

    await user.click(await button("Delete"));

    expect(paths()).toEqual(["/code/api", "/code/web"]);
    expect(state().workspaces.find((workspace) => workspace.id === web)!.folders ?? []).toEqual([]);
    expect(state().tabs).toEqual([]);
    expect(order.at(-1)).toBe("remove");
    expect(order).toContain("contains");
  });

  it("deletes nothing when it cannot tell what is inside", async () => {
    const user = await open();
    ipc.gitWorktreeContains.mockRejectedValue("no such command");

    await user.click(await button("Delete"));

    expect(await screen.findByRole("alert")).toHaveTextContent("no such command");
    expect(ipc.gitWorktreeRemove).not.toHaveBeenCalled();
    expect(state().tabs).toHaveLength(1);
  });

  it("keeps the workspace and says why when git refuses", async () => {
    ipc.gitWorktreeRemove.mockRejectedValue("fatal: cannot remove");
    const user = await open();

    await user.click(await button("Delete"));

    expect(await screen.findByRole("alert")).toHaveTextContent("cannot remove");
    expect(paths()).toHaveLength(2);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("offers no deletion for one that must stay", async () => {
    ipc.gitWorktreeInspect.mockResolvedValue(leftovers({ refusal: "This worktree is locked (usb)." }));
    await open("This worktree is locked (usb).");

    expect(screen.getByRole("alert")).toHaveTextContent("locked (usb)");
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
  });

  it("only closes the workspace of a folder that is already gone", async () => {
    ipc.gitWorktreeInspect.mockResolvedValue(null);
    const user = userEvent.setup();
    state().addWorkspace(FOLDER);
    render(<DeleteWorktreeDialog workspace={state().workspaces[0]!} onClose={onClose} />);

    await user.click(await button("Close workspace"));

    expect(paths()).toEqual([]);
    expect(ipc.gitWorktreeRemove).not.toHaveBeenCalled();
  });
});
