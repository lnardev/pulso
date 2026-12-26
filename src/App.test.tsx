import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { useAppStore } from "./store/useAppStore";

const platform = vi.hoisted(() => ({ isMacOs: false }));
vi.mock("./lib/platform", () => platform);
// The keys are what is under test, not the shells the tabs would start.
vi.mock("./components/TerminalPane/XtermView", () => ({ XtermView: () => null }));
// The app backend never answers here.
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<object>()), invoke: () => new Promise(() => {}) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => new Promise(() => {}) }));

const region = (name: string) => screen.queryByRole("region", { name });

describe("App layout", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  it("renders the three panels", () => {
    render(<App />);
    expect(region("Workspaces")).toBeVisible();
    expect(region("Terminal")).toBeVisible();
    expect(region("Inspector")).toBeVisible();
  });

  it("shows a notice in the corner while the list that says it is minimized", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Hide left panel" }));
    act(() => state().setNotice("Could not rename a.ts."));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Could not rename a.ts." }));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(state().notice).toBeNull();
  });

  it("minimizes the left panel to a rail, hides the right one and restores both", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Hide left panel" }));
    await user.click(screen.getByRole("button", { name: "Hide right panel" }));

    expect(region("Workspaces")).not.toBeInTheDocument();
    expect(region("Minimized workspaces")).toBeVisible();
    expect(region("Inspector")).not.toBeInTheDocument();
    expect(region("Minimized inspector")).toBeVisible();
    expect(region("Terminal")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Show left panel" }));
    await user.click(screen.getByRole("button", { name: "Show right panel" }));

    expect(region("Workspaces")).toBeVisible();
    expect(region("Inspector")).toBeVisible();
  });
});

const state = () => useAppStore.getState();
const workspace = (id: string, extra: { pinned?: boolean; archived?: boolean } = {}) => ({ id, name: id, path: `/${id}`, archived: false, ...extra });
/** Whether the key went on to whoever was to receive it. */
const press = (init: KeyboardEventInit) => fireEvent.keyDown(window, init);
const search = () => screen.queryByRole("searchbox", { name: "Search files" });

const LINUX = {
  newTab: { key: "T", code: "KeyT", ctrlKey: true, shiftKey: true },
  findFile: { key: "P", code: "KeyP", ctrlKey: true, shiftKey: true },
  second: { key: "2", code: "Digit2", ctrlKey: true },
};
const MAC = {
  newTab: { key: "t", code: "KeyT", metaKey: true },
  findFile: { key: "p", code: "KeyP", metaKey: true },
  second: { key: "2", code: "Digit2", metaKey: true },
};

describe.each([
  ["macOS", true, MAC],
  ["Linux and Windows", false, LINUX],
])("App shortcuts on %s", (_name, isMacOs, keys) => {
  beforeEach(() => {
    platform.isMacOs = isMacOs;
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.setState({ workspaces: [workspace("api"), workspace("gone", { archived: true }), workspace("web", { pinned: true })], activeWorkspaceId: "api" });
  });

  it("opens a tab, once for a held key", () => {
    render(<App />);
    const before = state().tabs.length;

    expect(press(keys.newTab)).toBe(false);
    expect(press({ ...keys.newTab, repeat: true })).toBe(false);

    expect(state().tabs).toHaveLength(before + 1);
  });

  it("goes to a workspace by its place in the sidebar, pinned ones first", () => {
    render(<App />);

    press(keys.second);
    expect(state().activeWorkspaceId).toBe("api");

    press({ ...keys.second, key: "1", code: "Digit1" });
    expect(state().activeWorkspaceId).toBe("web");
  });

  it("leaves a number without a workspace alone", () => {
    render(<App />);

    expect(press({ ...keys.second, key: "9", code: "Digit9" })).toBe(true);

    expect(state().activeWorkspaceId).toBe("api");
  });

  it("shows the file search, unfolding the panel and leaving another view", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Hide right panel" }));

    press(keys.findFile);
    expect(search()).toHaveFocus();

    fireEvent.click(screen.getByRole("tab", { name: /Changes/ }));
    press(keys.findFile);
    expect(search()).toHaveFocus();
  });

  it("does not look for files on another machine, which the panel cannot list", () => {
    useAppStore.setState({ activeWorkspaceId: "server", rightCollapsed: true });
    render(<App />);

    expect(press(keys.findFile)).toBe(true);

    expect(state().fileSearchWanted).toBe(false);
  });

  it.each(["dialog", "menu"])("does nothing while a %s is open", (role) => {
    render(<App />);
    const open = document.body.appendChild(document.createElement("div"));
    open.setAttribute("role", role);
    const before = state().tabs.length;

    expect([press(keys.newTab), press(keys.findFile), press(keys.second)]).toEqual([true, true, true]);
    open.remove();

    expect(state().tabs).toHaveLength(before);
    expect(state().activeWorkspaceId).toBe("api");
  });
});

describe("App shortcuts and the shell", () => {
  beforeEach(() => {
    platform.isMacOs = false;
    useAppStore.setState(useAppStore.getInitialState());
  });

  it("lets Ctrl with T or P alone through", () => {
    render(<App />);
    act(() => state().addTab());
    const before = state().tabs.length;

    expect(press({ key: "t", code: "KeyT", ctrlKey: true })).toBe(true);
    expect(press({ key: "p", code: "KeyP", ctrlKey: true })).toBe(true);

    expect(state().tabs).toHaveLength(before);
  });
});
