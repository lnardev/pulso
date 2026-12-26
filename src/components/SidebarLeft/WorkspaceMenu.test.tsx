import { act, render, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { WorkspaceList } from "./WorkspaceList";

const ipc = vi.hoisted(() => ({ confirmArchive: vi.fn(), confirmClose: vi.fn(), gitBranches: vi.fn(), gitBranch: vi.fn(), homeDir: vi.fn(), openInFileManager: vi.fn(), gitWorktreeLinked: vi.fn() }));
vi.mock("../../lib/tauri", () => ipc);
vi.mock("../../lib/platform", () => ({ isMacOs: true }));

const group = (name: string) => screen.getByRole("group", { name });
const row = (name: string) => within(group(name)).getByTitle(`/code/${name}`);
const menu = () => screen.queryByRole("menu", { name: "Workspace actions" });
const items = () => within(menu() as HTMLElement).getAllByRole("menuitem");
const item = (name: RegExp) => within(menu() as HTMLElement).getByRole("menuitem", { name });
const nameField = () => screen.queryByRole("textbox", { name: "Workspace name" });
const names = () => screen.getAllByRole("group").map((entry) => entry.getAttribute("aria-label"));
const workspace = (name: string) => useAppStore.getState().workspaces.find((entry) => entry.path === `/code/${name}`);

/** `api` and `web`, the last one in front. */
function open(): UserEvent {
  const user = userEvent.setup();
  useAppStore.getState().addWorkspace("/code/api");
  useAppStore.getState().addWorkspace("/code/web");
  render(<WorkspaceList />);
  return user;
}

async function show(user: UserEvent, on: string): Promise<void> {
  await user.pointer({ keys: "[MouseRight]", target: row(on) });
  await act(async () => {});
}

async function choose(user: UserEvent, on: string, what: RegExp): Promise<void> {
  await show(user, on);
  await user.click(item(what));
}

describe("workspace menu", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    ipc.gitBranches.mockResolvedValue({ current: "feature/x", local: ["feature/x"], remote: [] });
    ipc.openInFileManager.mockResolvedValue(undefined);
    ipc.gitWorktreeLinked.mockResolvedValue(false);
    ipc.homeDir.mockResolvedValue("/home/user");
    ipc.gitBranch.mockResolvedValue("feature/x");
  });

  it("offers what can be done with a project, naming its branch", async () => {
    const user = open();

    await show(user, "web");

    expect(ipc.gitBranches).toHaveBeenCalledWith("/code/web");
    expect(items().map((entry) => entry.textContent)).toEqual(["Copy path", "Copy branch namefeature/x", "New worktree…", "Worktrees…", "Rename workspace", "Mark as unread", "Pin", "Labels", "Open in file manager", "Select", "Archive⇧⌘⌫", "Close workspace"]);
  });

  it.each([
    ["the repository has no commits", () => ipc.gitBranches.mockResolvedValue({ current: "main", local: [], remote: [] })],
    ["the folder is not a repository", () => ipc.gitBranches.mockRejectedValue("not a git repository")],
  ])("offers no worktree when %s", async (_case, answer) => {
    answer();
    const user = open();

    await show(user, "web");

    expect(item(/New worktree/)).toBeDisabled();
    expect(item(/Worktrees…/)).toBeDisabled();
  });

  it("offers deleting only a folder git says is a linked worktree", async () => {
    const user = open();
    await show(user, "web");
    expect(within(menu() as HTMLElement).queryByRole("menuitem", { name: /Delete worktree/ })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");

    ipc.gitWorktreeLinked.mockResolvedValue(true);
    await show(user, "api");

    expect(item(/Delete worktree…/)).toBeEnabled();
    expect(ipc.gitWorktreeLinked).toHaveBeenLastCalledWith("/code/api");
  });

  it("offers deleting a worktree whose folder is already gone", async () => {
    ipc.gitWorktreeLinked.mockResolvedValue(null);
    const user = open();
    useAppStore.setState((state) => ({ workspaces: state.workspaces.map((entry, index) => (index === 1 ? { ...entry, worktreeOf: state.workspaces[0]!.id } : entry)) }));

    await show(user, "web");

    expect(item(/Delete worktree…/)).toBeEnabled();
  });

  it("shows the shortcut only for the project in front, which it acts on", async () => {
    const user = open();
    await show(user, "api");
    expect(item(/Archive/)).toHaveTextContent(/^Archive$/);
  });

  it("copies the path, or the branch", async () => {
    const user = open();

    await choose(user, "api", /Copy path/);
    expect(await navigator.clipboard.readText()).toBe("/code/api");

    await choose(user, "api", /Copy branch name/);
    expect(await navigator.clipboard.readText()).toBe("feature/x");
  });

  it("has no branch to copy outside a repository", async () => {
    ipc.gitBranches.mockRejectedValue("not a git repository");
    const user = open();
    await show(user, "api");
    expect(item(/Copy branch name/)).toBeDisabled();
  });

  it("closes a project for good, leaving nothing archived", async () => {
    const user = open();

    await choose(user, "api", /Close workspace/);

    expect(workspace("api")).toBeUndefined();
    expect(names()).toEqual(["web"]);
    expect(ipc.confirmClose).not.toHaveBeenCalled();
  });

  it("asks before closing running terminals, and keeps the project when refused", async () => {
    ipc.confirmClose.mockResolvedValue(false);
    const user = open();
    act(() => useAppStore.getState().addTab());

    await choose(user, "web", /Close workspace/);

    expect(ipc.confirmClose).toHaveBeenCalledWith("web");
    expect(workspace("web")).toBeDefined();
    expect(useAppStore.getState().tabs).toHaveLength(1);
  });

  it("closes the terminals of the project in front and moves to another", async () => {
    ipc.confirmClose.mockResolvedValue(true);
    const user = open();
    act(() => useAppStore.getState().addTab());

    await choose(user, "web", /Close workspace/);

    expect(useAppStore.getState().tabs).toHaveLength(0);
    expect(useAppStore.getState().activeWorkspaceId).toBe(workspace("api")?.id);
  });

  it("renames the project, keeping the old name when the new one is empty or abandoned", async () => {
    const user = open();

    await choose(user, "api", /Rename/);
    expect(nameField()).toHaveValue("api");
    await user.keyboard("Backend{Enter}");
    expect(workspace("api")?.name).toBe("Backend");
    expect(names()).toContain("Backend");

    await user.pointer({ keys: "[MouseRight]", target: within(group("Backend")).getByTitle("/code/api") });
    await user.click(item(/Rename/));
    await user.clear(nameField() as HTMLElement);
    await user.keyboard("{Enter}");
    expect(workspace("api")?.name).toBe("Backend");
  });

  it("marks a project as unread until it, or one of its terminals, is chosen", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
    const user = open();

    await choose(user, "api", /Mark as unread/);
    expect(within(group("api")).getByRole("img", { name: "Unread" })).toBeInTheDocument();
    await user.click(row("api"));
    expect(within(group("api")).queryByRole("img", { name: "Unread" })).not.toBeInTheDocument();

    await choose(user, "api", /Mark as unread/);
    act(() => useAppStore.getState().selectTab(useAppStore.getState().tabs[0].id));
    expect(workspace("api")?.unread).toBe(false);
  });

  it("keeps pinned projects apart, above the rest", async () => {
    const user = open();
    expect(screen.queryByRole("heading", { name: "Pinned" })).not.toBeInTheDocument();

    await choose(user, "web", /^Pin$/);
    expect(screen.getByRole("heading", { name: "Pinned" })).toBeInTheDocument();
    expect(names()).toEqual(["web", "api"]);
    expect(screen.getByRole("heading", { name: "Pinned" }).compareDocumentPosition(group("web"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByRole("heading", { name: "Workspaces" }).compareDocumentPosition(group("web"))).toBe(Node.DOCUMENT_POSITION_PRECEDING);

    await choose(user, "web", /Unpin/);
    expect(names()).toEqual(["api", "web"]);
    expect(screen.queryByRole("heading", { name: "Pinned" })).not.toBeInTheDocument();
  });

  it("opens the folder in the file manager, and says so when it cannot", async () => {
    const user = open();
    await choose(user, "api", /file manager/);
    expect(ipc.openInFileManager).toHaveBeenCalledWith("/code/api");

    ipc.openInFileManager.mockRejectedValueOnce("path does not exist");
    await choose(user, "api", /file manager/);
    expect(useAppStore.getState().notice).toContain("path does not exist");
  });

  it("archives the project, asking first while its terminals run", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
    ipc.confirmArchive.mockResolvedValue(true);
    const user = open();

    await choose(user, "api", /Archive/);

    expect(ipc.confirmArchive).toHaveBeenCalledWith("api");
    expect(workspace("api")?.archived).toBe(true);
  });

  it("gives the focus back, even after a right click on the menu itself", async () => {
    const user = open();
    const before = within(group("web")).getByRole("button", { name: "Archive web" });
    before.focus();
    await show(user, "api");

    await user.pointer({ keys: "[MouseRight]", target: item(/Copy path/) });
    await user.keyboard("{Escape}");

    expect(menu()).not.toBeInTheDocument();
    expect(before).toHaveFocus();
  });

  it("tags a project with colours, several at once, and takes them off", async () => {
    const user = open();
    const label = (name: string) => screen.getByRole("menuitemcheckbox", { name });
    const tags = () => within(group("api")).queryAllByRole("img", { name: / label$/ }).map((tag) => tag.getAttribute("aria-label"));

    await choose(user, "api", /Labels/);
    expect(item(/Labels/)).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("menuitemcheckbox").map((entry) => entry.textContent)).toEqual(["Red", "Orange", "Yellow", "Green", "Blue", "Purple"]);

    await user.click(label("Blue"));
    await user.click(label("Red"));
    expect(label("Red")).toBeChecked();
    expect(tags()).toEqual(["Red label", "Blue label"]);

    await user.click(label("Red"));
    expect(label("Red")).not.toBeChecked();
    expect(tags()).toEqual(["Blue label"]);
    expect(workspace("api")?.labels).toEqual(["blue"]);
  });

  describe("selecting several", () => {
    const tick = (name: string) => screen.getByRole("checkbox", { name });
    const bar = () => screen.queryByRole("toolbar", { name: "Selected workspaces" });
    const press = (user: UserEvent, name: string) => user.click(within(bar() as HTMLElement).getByRole("button", { name }));
    const archived = () => [workspace("api")?.archived, workspace("web")?.archived];

    it("starts with the project of the menu ticked and archives what is ticked", async () => {
      const user = open();
      await choose(user, "api", /Select/);
      expect(tick("api")).toBeChecked();
      expect(tick("web")).not.toBeChecked();
      expect(bar()).toHaveTextContent("1 selected");

      await user.click(tick("web"));
      expect(bar()).toHaveTextContent("2 selected");
      await press(user, "Archive");

      expect(archived()).toEqual([true, true]);
      expect(bar()).not.toBeInTheDocument();
    });

    it("takes the keyboard from the terminal while it is open, and gives it back", async () => {
      const user = open();
      const before = screen.getByRole("button", { name: "Add workspace" });
      before.focus();

      await choose(user, "api", /Select/);
      expect(bar()).toHaveFocus();

      await user.keyboard("{Escape}");
      expect(before).toHaveFocus();
    });

    it("has nothing to archive once everything is unticked", async () => {
      const user = open();
      await choose(user, "api", /Select/);
      await user.click(tick("api"));
      expect(within(bar() as HTMLElement).getByRole("button", { name: "Archive" })).toBeDisabled();
    });

    it.each([
      ["Cancel", (user: UserEvent) => press(user, "Cancel")],
      ["Escape", (user: UserEvent) => user.keyboard("{Escape}")],
    ])("is left with %s, archiving nothing", async (_how, leave) => {
      const user = open();
      await choose(user, "api", /Select/);
      await leave(user);
      expect(bar()).not.toBeInTheDocument();
      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
      expect(archived()).toEqual([false, false]);
    });

    it("asks about each project with running terminals, one at a time", async () => {
      useAppStore.getState().addWorkspace("/code/api");
      useAppStore.getState().addTab();
      useAppStore.getState().addWorkspace("/code/web");
      useAppStore.getState().addTab();
      ipc.confirmArchive.mockImplementation(async (name: string) => name === "web");
      const user = open();
      await choose(user, "api", /Select/);
      await user.click(tick("web"));

      await press(user, "Archive");

      expect(ipc.confirmArchive.mock.calls).toEqual([["api"], ["web"]]);
      expect(archived()).toEqual([false, true]);
    });
  });

  const archiveKeys = "{Meta>}{Shift>}{Backspace}{/Shift}{/Meta}";

  it("archives the project in front with the keys its menu prints, and closes it", async () => {
    const user = open();
    await show(user, "web");

    await user.keyboard(archiveKeys);

    expect(workspace("web")?.archived).toBe(true);
    expect(menu()).not.toBeInTheDocument();
  });

  it("archives nothing with those keys on the menu of another project", async () => {
    const user = open();
    await show(user, "api");

    await user.keyboard(archiveKeys);

    expect([workspace("api")?.archived, workspace("web")?.archived]).toEqual([false, false]);
    expect(menu()).toBeInTheDocument();
  });

  it("has nothing to offer for Home", async () => {
    useAppStore.getState().addTab();
    const user = open();
    await user.pointer({ keys: "[MouseRight]", target: within(group("Home")).getByRole("button", { name: "Home" }) });
    expect(menu()).not.toBeInTheDocument();
  });
});
