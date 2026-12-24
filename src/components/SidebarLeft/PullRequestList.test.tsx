import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { useBranchRequest } from "../../store/useBranchRequest";
import { PullRequestList } from "./PullRequestList";
import { WorkspaceList } from "./WorkspaceList";

const ipc = vi.hoisted(() => ({
  gitBranch: vi.fn<(cwd: string) => Promise<string>>(),
  homeDir: vi.fn(async () => "/home/user"),
  prCurrent: vi.fn(),
}));
vi.mock("../../lib/tauri", () => ipc);

const open = { number: 61, title: "solve conflicts", state: "open", draft: false, url: "u", base: "main", checks: null };
const heading = () => screen.queryByRole("heading", { name: "Pull requests" });
const row = () => screen.findByRole("button", { name: /#61.*solve conflicts.*api/ });

describe("PullRequestList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useBranchRequest.setState(useBranchRequest.getInitialState());
    ipc.gitBranch.mockImplementation(async (path) => (path === "/code/api" ? "feature/x" : "main"));
    ipc.prCurrent.mockResolvedValue({ provider: "github", request: open });
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addWorkspace("/code/web");
  });

  it("lists the requests of the workspaces, and goes to the one clicked", async () => {
    render(<PullRequestList />);

    await userEvent.click(await row());

    expect(useAppStore.getState().activeWorkspaceId).toBe(useAppStore.getState().workspaces[0].id);
    expect(heading()).toHaveTextContent("1");
    expect(ipc.prCurrent.mock.calls).toEqual([["/code/api"]]);
  });

  it("is not there while no workspace has a request", async () => {
    ipc.prCurrent.mockResolvedValue({ provider: "github", request: null });
    render(<PullRequestList />);
    await act(async () => {});

    expect(heading()).not.toBeInTheDocument();
  });

  it("folds its rows and keeps the count", async () => {
    render(<PullRequestList />);
    await row();

    await userEvent.click(within(heading() as HTMLElement).getByRole("button"));

    expect(screen.queryByRole("button", { name: /#61/ })).not.toBeInTheDocument();
    expect(heading()).toHaveTextContent("1");
  });

  it("drops the request of a workspace that goes back to the main branch", async () => {
    render(<PullRequestList />);
    await row();

    ipc.gitBranch.mockResolvedValue("main");
    await act(async () => void window.dispatchEvent(new Event("focus")));

    expect(heading()).not.toBeInTheDocument();
  });

  it("reads each branch once, however many parts of the sidebar show it", async () => {
    render(
      <>
        <WorkspaceList />
        <PullRequestList />
      </>,
    );
    await row();

    expect(ipc.gitBranch.mock.calls.map(([path]) => path).sort()).toEqual(["/code/api", "/code/web"]);
  });
});
