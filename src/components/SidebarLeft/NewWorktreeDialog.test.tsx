import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { NewWorktreeDialog } from "./NewWorktreeDialog";

const ipc = vi.hoisted(() => ({ gitBranches: vi.fn(), gitWorktreeCreate: vi.fn() }));
vi.mock("../../lib/tauri", () => ipc);

const onClose = vi.fn();
const field = () => screen.getByRole("textbox", { name: "New branch" });
const select = (name: string) => screen.getByRole("combobox", { name });
const create = () => screen.getByRole("button", { name: "Create worktree" });
const state = () => useAppStore.getState();

async function open() {
  const user = userEvent.setup();
  state().addWorkspace("/code/api");
  render(<NewWorktreeDialog workspace={state().workspaces[0]!} onClose={onClose} />);
  await screen.findByRole("option", { name: "dev" });
  return user;
}

describe("new worktree", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    ipc.gitBranches.mockResolvedValue({ current: "main", local: ["dev", "main"], remote: ["origin/main"] });
    ipc.gitWorktreeCreate.mockResolvedValue({ path: "/code/api.worktrees/login", warning: null });
  });
  afterEach(() => vi.restoreAllMocks());

  it("creates it from the current branch, opens it under its project and starts no agent", async () => {
    const user = await open();
    expect(select("Base branch")).toHaveValue("main");
    expect(create()).toBeDisabled();

    await user.type(field(), "login");
    await user.click(create());

    expect(ipc.gitWorktreeCreate).toHaveBeenCalledWith("/code/api", "login", "main");
    const [project, worktree] = state().workspaces;
    expect(worktree).toMatchObject({ path: "/code/api.worktrees/login", worktreeOf: project!.id });
    expect(state().activeWorkspaceId).toBe(worktree!.id);
    expect(state().tabs.filter((tab) => tab.startInput)).toEqual([]);
    expect(onClose).toHaveBeenCalled();
  });

  it("starts the chosen agent from the chosen base", async () => {
    const user = await open();

    await user.type(field(), "login");
    await user.selectOptions(select("Base branch"), "dev");
    await user.selectOptions(select("Agent"), "Claude");
    await user.click(create());

    expect(ipc.gitWorktreeCreate).toHaveBeenCalledWith("/code/api", "login", "dev");
    const active = state().tabs.find((tab) => tab.id === state().activeTabId);
    expect(active).toMatchObject({ startInput: "claude", workspaceId: state().activeWorkspaceId });
  });

  it("opens a worktree git made despite a failure, and says what failed", async () => {
    ipc.gitWorktreeCreate.mockResolvedValue({ path: "/code/api.worktrees/login", warning: "hook broke" });
    const user = await open();

    await user.type(field(), "login");
    await user.click(create());

    expect(state().workspaces.at(-1)).toMatchObject({ path: "/code/api.worktrees/login" });
    expect(state().notice).toContain("hook broke");
    expect(onClose).toHaveBeenCalled();
  });

  it("offers no agent on Windows", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Windows NT 10.0");
    await open();

    expect(screen.queryByRole("combobox", { name: "Agent" })).not.toBeInTheDocument();
  });

  it("says the task was not sent where no agent starts", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Windows NT 10.0");
    const user = userEvent.setup();
    state().addWorkspace("/code/api");
    render(<NewWorktreeDialog workspace={state().workspaces[0]!} onClose={onClose} instruction="fix the login" />);
    await screen.findByRole("option", { name: "dev" });
    expect(screen.getByRole("dialog")).not.toHaveTextContent("Claude starts with the task");

    await user.type(field(), "login");
    await user.click(create());

    expect(state().notice).toContain("The task was not sent");
    expect(state().tabs.filter((tab) => tab.startInput)).toEqual([]);
  });

  it("shows what git refused and keeps what was typed", async () => {
    ipc.gitWorktreeCreate.mockRejectedValue("fatal: a branch named 'login' already exists");
    const user = await open();

    await user.type(field(), "login");
    await user.click(create());

    expect(await screen.findByRole("alert")).toHaveTextContent("already exists");
    expect(field()).toHaveValue("login");
    expect(create()).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
    expect(state().workspaces).toHaveLength(1);
  });

  it("says that ignored files are not copied", async () => {
    await open();

    expect(screen.getByRole("dialog")).toHaveTextContent(".env and node_modules are not copied");
  });
});
