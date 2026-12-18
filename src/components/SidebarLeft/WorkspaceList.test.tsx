import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { WorkspaceList } from "./WorkspaceList";

const { confirmArchive } = vi.hoisted(() => ({
  confirmArchive: vi.fn<(name: string) => Promise<boolean>>(),
}));
vi.mock("../../lib/tauri", () => ({ confirmArchive }));

const group = (name: string) => screen.getByRole("group", { name });
const add = () => userEvent.click(screen.getByRole("button", { name: "Add workspace" }));

describe("WorkspaceList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
  });

  it("is headed Spaces", () => {
    render(<WorkspaceList />);
    expect(screen.getByRole("heading", { name: "Spaces" })).toBeInTheDocument();
  });

  it("asks to add a project", async () => {
    render(<WorkspaceList />);
    await add();
    expect(useAppStore.getState().addingProject).toBe(true);
  });

  it("groups sessions under their workspace and activates the one clicked", async () => {
    const { addTab, addWorkspace, markExited } = useAppStore.getState();
    addTab();
    addWorkspace("/code/api");
    addTab();
    markExited(useAppStore.getState().tabs[1].id);
    render(<WorkspaceList />);

    expect(within(group("api")).getByRole("img", { name: "Process exited" })).toBeInTheDocument();
    await userEvent.click(within(group("Home")).getByRole("button", { name: /Terminal 1$/ }));

    expect(useAppStore.getState().activeWorkspaceId).toBeNull();
    expect(useAppStore.getState().activeTabId).toBe(useAppStore.getState().tabs[0].id);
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
