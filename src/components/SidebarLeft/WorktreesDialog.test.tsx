import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { WorktreesDialog } from "./WorktreesDialog";

const ipc = vi.hoisted(() => ({ gitWorktreeList: vi.fn(), gitWorktreePrune: vi.fn() }));
vi.mock("../../lib/tauri", () => ipc);

const onClose = vi.fn();
const onNew = vi.fn();
const tree = (path: string, branch: string | null, more: { main?: boolean; missing?: boolean; prunable?: boolean; locked?: string } = {}) => ({ path, branch, commit: "abc1234", main: false, missing: false, locked: null, prunable: false, ...more });
const row = (name: RegExp) => screen.findByRole("button", { name });
const state = () => useAppStore.getState();
const paths = () => state().workspaces.map((workspace) => workspace.path);

async function open(path = "/code/api") {
  const user = userEvent.setup();
  state().addWorkspace(path);
  render(<WorktreesDialog workspace={state().workspaces.at(-1)!} onClose={onClose} onNew={onNew} />);
  return user;
}

describe("worktrees", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    ipc.gitWorktreeList.mockResolvedValue([
      tree("/code/api", "main", { main: true }),
      tree("/elsewhere/fix", "fix"),
      tree("/code/api.worktrees/loose", null),
      tree("/code/api.worktrees/gone", "gone", { missing: true, prunable: true }),
    ]);
  });

  it("lists the main checkout and the linked ones with what each has checked out", async () => {
    await open();

    expect(await row(/main checkout/)).toHaveTextContent("main");
    expect(await row(/elsewhere\/fix/)).toHaveTextContent("fix");
    expect(await row(/loose/)).toHaveTextContent("abc1234");
    expect(ipc.gitWorktreeList).toHaveBeenCalledWith("/code/api");
  });

  it("opens the chosen one as a workspace under its project", async () => {
    const user = await open();

    await user.click(await row(/elsewhere\/fix/));

    const [project, worktree] = state().workspaces;
    expect(worktree).toMatchObject({ path: "/elsewhere/fix", worktreeOf: project!.id });
    expect(state().activeWorkspaceId).toBe(worktree!.id);
    expect(onClose).toHaveBeenCalled();
  });

  it("brings forward the one already open, even from a folder inside it", async () => {
    state().addWorkspace("/elsewhere/fix/app");
    const user = await open();

    await user.click(await row(/elsewhere\/fix/));

    expect(paths()).toEqual(["/elsewhere/fix/app", "/code/api"]);
    expect(state().activeWorkspaceId).toBe(state().workspaces[0]!.id);
  });

  it("prefers the workspace of the folder itself to one inside it", async () => {
    state().addWorkspace("/elsewhere/fix/app");
    state().addWorkspace("/elsewhere/fix");
    const user = await open();

    await user.click(await row(/elsewhere\/fix/));

    expect(state().activeWorkspaceId).toBe(state().workspaces[1]!.id);
  });

  it("does not open one whose folder is gone", async () => {
    await open();

    const gone = await row(/gone/);
    expect(gone).toBeDisabled();
    expect(gone).toHaveTextContent("missing");
  });

  it("leads to making a new one", async () => {
    const user = await open();

    await user.click(await row(/New worktree/));

    expect(onNew).toHaveBeenCalled();
  });

  it("forgets the missing ones only after naming them", async () => {
    ipc.gitWorktreePrune.mockResolvedValue(undefined);
    const user = await open();

    await user.click(await row(/Clean up missing/));
    expect(screen.getByRole("dialog")).toHaveTextContent("git worktree repair");
    await user.click(await row(/^Cancel$/));
    expect(ipc.gitWorktreePrune).not.toHaveBeenCalled();

    await user.click(await row(/Clean up missing/));
    ipc.gitWorktreeList.mockResolvedValue([tree("/code/api", "main", { main: true })]);
    await user.click(await row(/^Forget/));

    expect(ipc.gitWorktreePrune).toHaveBeenCalledWith("/code/api");
    await waitFor(() => expect(screen.queryByRole("button", { name: /gone/ })).not.toBeInTheDocument());
  });

  it("offers no cleaning when nothing is missing", async () => {
    ipc.gitWorktreeList.mockResolvedValue([tree("/code/api", "main", { main: true }), tree("/usb/away", "away", { missing: true, locked: "usb" })]);
    await open();

    await row(/away/);
    expect(screen.queryByRole("button", { name: /Clean up missing/ })).not.toBeInTheDocument();
  });

  it("shows why they could not be read", async () => {
    ipc.gitWorktreeList.mockRejectedValue("fatal: not a git repository");
    await open();

    expect(await screen.findByRole("alert")).toHaveTextContent("not a git repository");
  });
});
