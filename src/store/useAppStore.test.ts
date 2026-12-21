import { beforeEach, describe, expect, it } from "vitest";
import { tabLabel, useAppStore } from "./useAppStore";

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

describe("file tabs", () => {
  const state = () => useAppStore.getState();
  const open = (...paths: string[]) => paths.forEach((path) => state().openFile(path));
  const paths = () => state().files.map((file) => file.path);

  beforeEach(() => {
    useAppStore.setState(useAppStore.getInitialState());
    state().addWorkspace("/code/api");
    state().addTab();
  });

  it("opens a file once in front of the terminals, and a terminal takes its place back", () => {
    open("/code/api/a.md", "/code/api/b.ts", "/code/api/a.md");
    expect(paths()).toEqual(["/code/api/a.md", "/code/api/b.ts"]);
    expect(state().shownFile).toBe("/code/api/a.md");

    state().selectTab(state().tabs[0].id);
    expect(state().shownFile).toBeNull();
    expect(paths()).toHaveLength(2);

    open("/code/api/a.md");
    state().addTab();
    expect(state().shownFile).toBeNull();
  });

  it("shows the neighbour when the file in front is closed, then the terminal", () => {
    open("a", "b", "c", "b");

    state().closeFile("b");
    expect(state().shownFile).toBe("a");
    state().closeFile("c");
    expect(state().shownFile).toBe("a");
    state().closeFile("a");

    expect(state().shownFile).toBeNull();
    expect(paths()).toEqual([]);
  });

  it("keeps the files of each workspace apart, and drops those of an archived one", () => {
    open("/code/api/a");
    state().addWorkspace("/code/web");
    expect(state().shownFile).toBeNull();
    open("/code/web/b");

    state().selectWorkspace(state().workspaces[0].id);
    expect(state().shownFile).toBeNull();
    state().archiveWorkspace(state().workspaces[1].id);

    expect(paths()).toEqual(["/code/api/a"]);
  });

  it("remembers which markdown file is shown as source", () => {
    open("a.md", "b.md");

    state().setFileSource("a.md", true);

    expect(state().files.map((file) => file.source)).toEqual([true, false]);
  });

  it("opens no file at Home", () => {
    state().selectWorkspace(null);

    open("/etc/hosts");

    expect(state().files).toEqual([]);
    expect(state().shownFile).toBeNull();
  });
});

describe("folders of a workspace", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  const workspace = () => {
    useAppStore.getState().addWorkspace("/code/api");
    return useAppStore.getState().workspaces[0];
  };
  const folders = () => useAppStore.getState().workspaces[0].folders;

  it("starts with none and adds one beside the main folder", () => {
    const { id } = workspace();
    expect(folders()).toBeUndefined();

    useAppStore.getState().addFolder(id, "/code/web");

    expect(folders()).toEqual(["/code/web"]);
  });

  it("does not add the same folder twice, the main folder, or nothing", () => {
    const { id } = workspace();

    for (const path of ["/code/web", "/code/web", "/code/api", "/code/api/", "  "]) useAppStore.getState().addFolder(id, path);

    expect(folders()).toEqual(["/code/web"]);
  });

  it("removes only the folder it is told to, and not the main one", () => {
    const { id } = workspace();
    useAppStore.getState().addFolder(id, "/code/web");
    useAppStore.getState().addFolder(id, "/code/docs");

    useAppStore.getState().removeFolder(id, "/code/web");
    useAppStore.getState().removeFolder(id, "/code/api");

    expect(folders()).toEqual(["/code/docs"]);
    expect(useAppStore.getState().workspaces[0].path).toBe("/code/api");
  });
});

describe("terminal names", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  const labels = (): string[] => {
    const { tabs } = useAppStore.getState();
    return tabs.map((tab) => tabLabel(tab));
  };

  it("calls each terminal Terminal and its place in the workspace", () => {
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
    useAppStore.getState().addTab();
    useAppStore.getState().addTab();

    expect(labels()).toEqual(["Terminal 1", "Terminal 2", "Terminal 3"]);
  });

  it("keeps each name when another terminal closes, and gives a freed number to the next one", () => {
    useAppStore.getState().addWorkspace("/code/api");
    for (let i = 0; i < 3; i += 1) useAppStore.getState().addTab();
    const [first, second] = useAppStore.getState().tabs;
    useAppStore.getState().closeTab(first.id);
    expect(labels()).toEqual(["Terminal 2", "Terminal 3"]);

    useAppStore.getState().addTab();
    expect(labels()).toEqual(["Terminal 2", "Terminal 3", "Terminal 1"]);
    expect(second.ordinal).toBe(2);
  });

  it("counts apart in each workspace, whatever the workspace is called", () => {
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
    useAppStore.getState().addWorkspace("/code/web");
    useAppStore.getState().addTab();
    expect(labels()).toEqual(["Terminal 1", "Terminal 1"]);

    const [api] = useAppStore.getState().workspaces;
    useAppStore.getState().renameWorkspace(api.id, "backend");
    expect(labels()).toEqual(["Terminal 1", "Terminal 1"]);
  });

  it("puts the name the user chose first, and numbers the terminals outside a workspace too", () => {
    useAppStore.getState().addTab();
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
    const [home, own] = useAppStore.getState().tabs;
    useAppStore.getState().renameTab(own.id, "server");

    expect(labels()).toEqual(["Terminal 1", "server"]);
    expect(home.workspaceId).toBeNull();
  });
});

describe("drafts of files", () => {
  const state = () => useAppStore.getState();
  const path = "/code/api/a.ts";

  beforeEach(() => {
    useAppStore.setState(useAppStore.getInitialState());
    state().addWorkspace("/code/api");
    state().addTab();
    state().openFile(path);
  });

  it("keeps the text typed in a file and when its disk copy was read, until it is saved", () => {
    state().setDraft(path, { text: "typed", saved: "", modified: 7 });
    expect(state().drafts[path]).toEqual({ text: "typed", saved: "", modified: 7 });

    state().setDraft(path, null);
    expect(state().drafts).toEqual({});
  });

  it("forgets the draft of a file whose tab closes", () => {
    state().setDraft(path, { text: "typed", saved: "", modified: 7 });
    state().closeFile(path);
    expect(state().drafts).toEqual({});
  });

  it.each(["archiveWorkspace", "removeWorkspace"] as const)("forgets the drafts of a workspace that %s", (action) => {
    const [workspace] = state().workspaces;
    state().setDraft(path, { text: "typed", saved: "", modified: 7 });

    state()[action](workspace.id);

    expect(state().drafts).toEqual({});
  });
});
