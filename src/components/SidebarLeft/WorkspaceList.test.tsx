import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { WorkspaceList } from "./WorkspaceList";

const { confirmArchive } = vi.hoisted(() => ({
  confirmArchive: vi.fn<(name: string) => Promise<boolean>>(),
}));
vi.mock("../../lib/tauri", () => ({ confirmArchive }));

const group = (name: string) => screen.getByRole("group", { name });
const add = () => userEvent.click(screen.getByRole("button", { name: "Add workspace" }));

describe("WorkspaceList", () => {
  afterEach(() => void vi.useRealTimers());

  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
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

  it("folds the terminals of a project away and back", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
    render(<WorkspaceList />);
    const fold = within(group("api")).getByRole("button", { name: "Terminals of api" });
    expect(fold).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(fold);
    expect(within(group("api")).queryByRole("button", { name: /Running/ })).not.toBeInTheDocument();

    await userEvent.click(fold);
    expect(within(group("api")).getByRole("button", { name: /Running/ })).toBeInTheDocument();
  });

  it("joins the terminals of a project with a line down from it and a branch to each", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
    useAppStore.getState().addTab();
    useAppStore.getState().addWorkspace("/code/web");
    render(<WorkspaceList />);

    const api = group("api");
    expect(api.querySelectorAll("[data-trunk]")).toHaveLength(1);
    expect(api.querySelectorAll("[data-branch]")).toHaveLength(2);
    expect(group("web").querySelectorAll("[data-trunk]")).toHaveLength(0);

    await userEvent.click(within(api).getByRole("button", { name: "Terminals of api" }));
    expect(api.querySelectorAll("[data-trunk], [data-branch]")).toHaveLength(0);
  });

  it("says how long each terminal has been open, as time passes", () => {
    vi.useFakeTimers();
    useAppStore.getState().addTab();
    render(<WorkspaceList />);
    expect(screen.getByRole("button", { name: /Terminal 1/ })).toHaveTextContent("now");

    act(() => void vi.advanceTimersByTime(5 * 60_000));

    expect(screen.getByRole("button", { name: /Terminal 1/ })).toHaveTextContent("5m");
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
    await userEvent.click(within(group("Home")).getByRole("button", { name: /Terminal 1/ }));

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
