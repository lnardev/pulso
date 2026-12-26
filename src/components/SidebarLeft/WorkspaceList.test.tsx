import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useBranchRequest } from "../../store/useBranchRequest";
import { useAppStore } from "../../store/useAppStore";
import { useGitStore } from "../../store/useGitStore";
import { WorkspaceList } from "./WorkspaceList";

const ipc = vi.hoisted(() => ({
  confirmArchive: vi.fn<(name: string) => Promise<boolean>>(),
  gitBranch: vi.fn<(cwd: string) => Promise<string>>(),
  homeDir: vi.fn<() => Promise<string>>(),
  prCurrent: vi.fn(),
}));
vi.mock("../../lib/tauri", () => ipc);
const { confirmArchive } = ipc;

const group = (name: string) => screen.getByRole("group", { name });
const add = () => userEvent.click(screen.getByRole("button", { name: "Add workspace" }));

describe("WorkspaceList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ipc.gitBranch.mockResolvedValue("feature/x");
    ipc.homeDir.mockResolvedValue("/home/user");
    useAppStore.setState(useAppStore.getInitialState());
    useGitStore.setState(useGitStore.getInitialState());
    useBranchRequest.setState(useBranchRequest.getInitialState());
    ipc.prCurrent.mockResolvedValue({ provider: "github", request: null });
  });

  const withWorktree = (path: string) => {
    const { addWorkspace } = useAppStore.getState();
    addWorkspace("/code/api");
    addWorkspace("/code/web");
    addWorkspace(path, useAppStore.getState().workspaces[0]!.id);
    render(<WorkspaceList />);
  };

  it("hangs a worktree from its project and counts only projects", () => {
    withWorktree("/code/api.worktrees/login");

    expect(screen.getAllByRole("group").map((entry) => entry.getAttribute("aria-label"))).toEqual(["api", "login", "web"]);
    expect(group("login")).toHaveClass("border-l");
    expect(group("web")).not.toHaveClass("border-l");
    expect(screen.getByRole("button", { name: "Workspaces" })).toHaveTextContent("Workspaces2");
  });

  it("titles the worktrees of a project once, above the first", () => {
    withWorktree("/code/api.worktrees/login");
    act(() => useAppStore.getState().addWorkspace("/code/api.worktrees/logout", useAppStore.getState().workspaces[0]!.id));

    expect(within(group("login")).getByText("Worktrees")).toBeInTheDocument();
    expect(screen.getAllByText("Worktrees")).toHaveLength(1);
  });

  it.each([
    ["login", "feature/x", true],
    ["feature-x", "feature/x", false],
  ])("says the branch of the worktree %s on %s only when its name does not: %s", async (name, branch, said) => {
    withWorktree(`/code/api.worktrees/${name}`);
    await within(group("api")).findByText(branch);
    const worktree = within(group(name));

    expect(worktree.queryByText(branch) !== null).toBe(said);
    expect(worktree.queryByText(/code\/api\.worktrees/)).not.toBeInTheDocument();
    expect(worktree.getByTitle(`/code/api.worktrees/${name}`)).toBeInTheDocument();
  });

  const request = (state: "open" | "merged" | "closed", draft = false) => ({ provider: "github", request: { number: 61, title: "t", state, draft, url: "u", base: "main", checks: null } });

  it.each([
    ["open", false, "Pull request #61, open"],
    ["open", true, "Pull request #61, draft"],
    ["merged", false, "Pull request #61, merged"],
    ["closed", false, "Pull request #61, closed"],
  ] as const)("marks a project whose request is %s (draft: %s)", async (state, draft, label) => {
    ipc.prCurrent.mockResolvedValue(request(state, draft));
    useAppStore.getState().addWorkspace("/code/api");
    render(<WorkspaceList />);

    expect(await within(group("api")).findByRole("img", { name: label })).toBeInTheDocument();
  });

  it("does not ask for the request of the main branch", async () => {
    ipc.gitBranch.mockResolvedValue("main");
    useAppStore.getState().addWorkspace("/code/api");
    render(<WorkspaceList />);
    await within(group("api")).findByText("main");

    expect(ipc.prCurrent).not.toHaveBeenCalled();
  });

  it("asks for the request again on coming back to the window, but not within five minutes", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    ipc.prCurrent.mockResolvedValue(request("open"));
    useAppStore.getState().addWorkspace("/code/api");
    render(<WorkspaceList />);
    await within(group("api")).findByRole("img", { name: "Pull request #61, open" });

    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(ipc.prCurrent).toHaveBeenCalledTimes(1);

    now.mockReturnValue(1_000_000 + 5 * 60_000);
    ipc.prCurrent.mockResolvedValue(request("merged"));
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(await within(group("api")).findByRole("img", { name: "Pull request #61, merged" })).toBeInTheDocument();
    now.mockRestore();
  });

  it("is headed Workspaces", () => {
    render(<WorkspaceList />);
    expect(screen.getByRole("heading", { name: "Workspaces" })).toBeInTheDocument();
  });

  it("shows each project with its initial on a colour of its own", () => {
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addWorkspace("/code/web");
    render(<WorkspaceList />);

    const [api, web] = ["api", "web"].map((name) => within(group(name)).getByText(name.charAt(0)));
    expect(api).toHaveAttribute("aria-hidden", "true");
    expect(api.className).not.toBe(web.className);
  });

  it("shows the branch and folder of each project, and none of its terminals", async () => {
    useAppStore.getState().addWorkspace("/home/user/code/api");
    useAppStore.getState().addTab();
    render(<WorkspaceList />);

    expect(await within(group("api")).findByText("feature/x")).toBeInTheDocument();
    expect(await within(group("api")).findByText("~/code/api")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Terminal/ })).not.toBeInTheDocument();
  });

  it("leaves the branch out of a folder that is no repository", async () => {
    ipc.gitBranch.mockRejectedValue("not a git repository");
    useAppStore.getState().addWorkspace("/code/api");
    render(<WorkspaceList />);
    await act(async () => {});

    expect(within(group("api")).getByText("/code/api")).toBeInTheDocument();
    expect(within(group("api")).queryByText("feature/x")).not.toBeInTheDocument();
  });

  it("reads the branch again when the window is back in front", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    render(<WorkspaceList />);
    await screen.findByText("feature/x");
    ipc.gitBranch.mockResolvedValue("main");

    act(() => void window.dispatchEvent(new Event("focus")));

    expect(await screen.findByText("main")).toBeInTheDocument();
  });

  it("follows the branch of the repository in front as it changes", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    render(<WorkspaceList />);
    await screen.findByText("feature/x");

    act(() => useGitStore.setState({ cwd: "/code/api", status: { branch: "fix/y", upstream: null, ahead: 0, behind: 0, prefix: "", files: [] } }));

    expect(screen.getByText("fix/y")).toBeInTheDocument();
  });

  it("asks to add a project", async () => {
    render(<WorkspaceList />);
    await add();
    expect(useAppStore.getState().addingProject).toBe(true);
  });

  it("does not put a status read earlier over the branch just read", async () => {
    useGitStore.setState({ cwd: "/code/api", status: { branch: "old", upstream: null, ahead: 0, behind: 0, prefix: "", files: [] } });
    useAppStore.getState().addWorkspace("/code/api");
    render(<WorkspaceList />);

    expect(await screen.findByText("feature/x")).toBeInTheDocument();
    expect(screen.queryByText("old")).not.toBeInTheDocument();
  });

  it("chooses a project from its folder line too", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addWorkspace("/code/web");
    render(<WorkspaceList />);

    await userEvent.click(within(group("api")).getByText("/code/api"));

    expect(useAppStore.getState().activeWorkspaceId).toBe(useAppStore.getState().workspaces[0].id);
  });

  it("reads the branches again when another project is chosen", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addWorkspace("/code/web");
    render(<WorkspaceList />);
    await act(async () => {});
    ipc.gitBranch.mockClear();

    await userEvent.click(within(group("api")).getByRole("button", { name: "api" }));

    expect(ipc.gitBranch.mock.calls.map(([path]) => path).sort()).toEqual(["/code/api", "/code/web"]);
  });

  it("shows the notices of failed actions", () => {
    useAppStore.getState().setNotice("Could not add the project.");
    render(<WorkspaceList />);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not add the project.");
  });
});

describe("archiving a workspace", () => {
  const archive = () => userEvent.click(screen.getByRole("button", { name: "Archive api" }));
  const archived = () => useAppStore.getState().workspaces[0].archived;

  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    ipc.gitBranch.mockResolvedValue("feature/x");
    ipc.homeDir.mockResolvedValue("/home/user");
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
  });

  it.each([
    ["changes nothing when the confirmation is cancelled", false, false, 1],
    ["hides it and closes its terminals once confirmed", true, true, 0],
  ])("%s", async (_label, answer, expectedArchived, expectedTabs) => {
    confirmArchive.mockResolvedValue(answer);
    render(<WorkspaceList />);
    await archive();
    expect(confirmArchive).toHaveBeenCalledWith("api");
    expect(archived()).toBe(expectedArchived);
    expect(useAppStore.getState().tabs).toHaveLength(expectedTabs);
  });

  it("does not ask when no terminal is running", async () => {
    useAppStore.getState().markExited(useAppStore.getState().tabs[0].id);
    render(<WorkspaceList />);
    await archive();
    expect(confirmArchive).not.toHaveBeenCalled();
    expect(archived()).toBe(true);
  });
});
