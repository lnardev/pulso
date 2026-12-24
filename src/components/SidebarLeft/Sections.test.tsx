import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { useBranchRequest } from "../../store/useBranchRequest";
import { AgentList } from "./AgentList";
import { WorkspaceList } from "./WorkspaceList";

const ipc = vi.hoisted(() => ({
  gitBranch: vi.fn(async () => "main"),
  homeDir: vi.fn(async () => "/home/user"),
  prCurrent: vi.fn(),
}));
vi.mock("../../lib/tauri", () => ipc);

const heading = (name: string) => screen.getByRole("heading", { name });
const fold = (name: string) => userEvent.click(within(heading(name)).getByRole("button", { name }));
const project = (name: string) => screen.queryByRole("group", { name });

describe("sidebar sections", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useBranchRequest.setState(useBranchRequest.getInitialState());
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addWorkspace("/code/web");
  });

  it("folds the workspaces and brings them back, saying how many there are", async () => {
    render(<WorkspaceList />);
    expect(heading("Workspaces")).toHaveTextContent("2");

    await fold("Workspaces");
    expect(project("api")).not.toBeInTheDocument();
    expect(within(heading("Workspaces")).getByRole("button")).toHaveAttribute("aria-expanded", "false");
    expect(useAppStore.getState().preferences.foldedSections).toEqual(["workspaces"]);

    await fold("Workspaces");
    expect(project("api")).toBeInTheDocument();
  });

  it("folds the pinned projects apart from the others", async () => {
    const [api] = useAppStore.getState().workspaces;
    useAppStore.setState({ workspaces: useAppStore.getState().workspaces.map((entry) => (entry.id === api.id ? { ...entry, pinned: true } : entry)) });
    render(<WorkspaceList />);

    await fold("Pinned");

    expect(project("api")).not.toBeInTheDocument();
    expect(project("web")).toBeInTheDocument();
  });

  it("shows the workspaces again when one is about to be added", async () => {
    render(<WorkspaceList />);
    await fold("Workspaces");

    await userEvent.click(screen.getByRole("button", { name: "Add workspace" }));

    expect(project("api")).toBeInTheDocument();
  });

  it("folds the agents, and still tells that one is waiting", async () => {
    useAppStore.getState().addTab();
    const [tab] = useAppStore.getState().tabs;
    useAppStore.getState().setSession(tab.id, "s1");
    useAppStore.getState().setAgents([{ sessionId: "s1", agent: "claude", state: "blocked" }]);
    render(<AgentList />);
    expect(screen.queryByRole("img", { name: "An agent is waiting" })).not.toBeInTheDocument();

    await fold("Agents");

    expect(screen.queryByText("blocked")).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "An agent is waiting" })).toBeInTheDocument();
  });
});
