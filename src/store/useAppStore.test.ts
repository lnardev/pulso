import { beforeEach, describe, expect, it } from "vitest";
import { useAppStore } from "./useAppStore";

describe("panel state", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  it.each([
    ["toggleLeftPanel", "leftCollapsed", "rightCollapsed"],
    ["toggleRightPanel", "rightCollapsed", "leftCollapsed"],
  ] as const)("%s collapses only its panel and a second toggle expands it", (action, own, other) => {
    useAppStore.getState()[action]();
    expect(useAppStore.getState()[own]).toBe(true);
    expect(useAppStore.getState()[other]).toBe(false);

    useAppStore.getState()[action]();
    expect(useAppStore.getState()[own]).toBe(false);
  });
});

describe("terminal tabs", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  const open = (count: number): string[] => {
    for (let i = 0; i < count; i += 1) useAppStore.getState().addTab();
    return useAppStore.getState().tabs.map((tab) => tab.id);
  };

  it("adds tabs with unique ids and activates the newest", () => {
    const [first, second] = open(2);
    expect(first).not.toBe(second);
    expect(useAppStore.getState().activeTabId).toBe(second);
    expect(useAppStore.getState().tabs.map((tab) => tab.number)).toEqual([1, 2]);
  });

  it.each([
    ["the left neighbour", 1, 0],
    ["the right neighbour when it was first", 0, 1],
  ])("closing the active tab activates %s", (_label, closed, expected) => {
    const ids = open(3);
    useAppStore.getState().selectTab(ids[closed]);
    useAppStore.getState().closeTab(ids[closed]);
    expect(useAppStore.getState().activeTabId).toBe(ids[expected]);
  });

  it("keeps the active tab when another one closes", () => {
    const [first, second] = open(2);
    useAppStore.getState().closeTab(first);
    expect(useAppStore.getState().activeTabId).toBe(second);
  });

  it("has no active tab after closing the last one", () => {
    const [only] = open(1);
    useAppStore.getState().closeTab(only);
    expect(useAppStore.getState().activeTabId).toBeNull();
    expect(useAppStore.getState().tabs).toEqual([]);
  });

  it("marks an exited tab without removing it", () => {
    const [first, second] = open(2);
    useAppStore.getState().markExited(first);
    expect(useAppStore.getState().tabs.map((tab) => [tab.id, tab.exited])).toEqual([
      [first, true],
      [second, false],
    ]);
  });
});

describe("workspaces", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  const state = () => useAppStore.getState();
  const openIn = (path: string): string => {
    state().addWorkspace(path);
    state().addTab();
    return state().activeTabId ?? "";
  };

  it("names a workspace after its folder and puts new tabs in it", () => {
    const tab = openIn("/code/my api/");
    const [workspace] = state().workspaces;
    expect(workspace.name).toBe("my api");
    expect(state().tabs).toEqual([expect.objectContaining({ id: tab, workspaceId: workspace.id })]);
  });

  it("selects a folder added twice instead of duplicating it", () => {
    const first = openIn("/code/api");
    openIn("/code/web");
    state().addWorkspace("/code/api");
    expect(state().workspaces).toHaveLength(2);
    expect(state().activeTabId).toBe(first);
  });

  it("follows the tab that is selected, and returns to its tab when a workspace is selected", () => {
    const api = openIn("/code/api");
    const web = openIn("/code/web");
    state().selectTab(api);
    expect(state().activeWorkspaceId).toBe(state().workspaces[0].id);

    state().selectWorkspace(state().workspaces[1].id);
    expect(state().activeTabId).toBe(web);
  });

  it("closing the only tab of a workspace does not jump to another one", () => {
    openIn("/code/api");
    const web = openIn("/code/web");
    state().closeTab(web);
    expect(state().activeTabId).toBeNull();
    expect(state().activeWorkspaceId).toBe(state().workspaces[1].id);
  });
});

describe("archived workspaces", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  const state = () => useAppStore.getState();
  const openIn = (path: string): string => {
    state().addWorkspace(path);
    state().addTab();
    return state().activeTabId ?? "";
  };

  it("moves to another workspace when the active one is archived", () => {
    const api = openIn("/code/api");
    openIn("/code/web");
    state().archiveWorkspace(state().workspaces[1].id);
    expect(state().activeTabId).toBe(api);
    expect(state().tabs.map((tab) => tab.id)).toEqual([api]);
  });

  it("falls back to the Home group when none is left", () => {
    openIn("/code/api");
    state().archiveWorkspace(state().workspaces[0].id);
    expect(state().activeWorkspaceId).toBeNull();
    expect(state().activeTabId).toBeNull();
  });

  it("keeps the current workspace when another one is archived", () => {
    openIn("/code/api");
    const web = openIn("/code/web");
    state().archiveWorkspace(state().workspaces[0].id);
    expect(state().activeTabId).toBe(web);
  });

  it("restores an archived folder that is added again", () => {
    openIn("/code/api");
    state().archiveWorkspace(state().workspaces[0].id);
    state().addWorkspace("/code/api");
    expect(state().workspaces).toEqual([expect.objectContaining({ archived: false })]);
  });
});
