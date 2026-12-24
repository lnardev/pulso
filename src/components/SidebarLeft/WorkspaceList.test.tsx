import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { useGitStore } from "../../store/useGitStore";
import { WorkspaceList } from "./WorkspaceList";

const ipc = vi.hoisted(() => ({
  confirmArchive: vi.fn<(name: string) => Promise<boolean>>(),
  gitBranch: vi.fn<(cwd: string) => Promise<string>>(),
  homeDir: vi.fn<() => Promise<string>>(),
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
