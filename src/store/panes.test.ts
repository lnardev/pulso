import { beforeEach, describe, expect, it } from "vitest";
import { paneIds, place } from "../lib/panes";
import { panesOf, shownIn } from "./arrange";
import { useAppStore } from "./useAppStore";

const state = () => useAppStore.getState();
const panes = () => paneIds(panesOf(state()).layout);
const tabsIn = (pane: string) => state().tabs.filter((tab) => (tab.paneId ?? "main") === pane).map((tab) => tab.number);
const numberOf = (id: string | null) => state().tabs.find((tab) => tab.id === id)?.number;

describe("split panes", () => {
  beforeEach(() => {
    useAppStore.setState(useAppStore.getInitialState());
    state().addWorkspace("/code/api");
    state().addTab();
  });

  it("opens a new terminal in the new pane, which takes the focus", () => {
    state().splitPane("right");

    const [first, second] = panes();
    expect(tabsIn(first)).toEqual([1]);
    expect(tabsIn(second)).toEqual([2]);
    expect(panesOf(state()).focused).toBe(second);
    expect(numberOf(state().activeTabId)).toBe(2);
    expect(numberOf(shownIn(state(), first).tab)).toBe(1);
  });

  it("leaves the pane that is split showing what it showed", () => {
    state().addTab();
    state().selectTab(state().tabs[0].id);

    state().splitPane("right");

    expect(numberOf(shownIn(state(), "main").tab)).toBe(1);
  });

  it("shows the neighbour when the front tab of a pane without the focus is closed", () => {
    state().addTab();
    state().addTab();
    state().selectTab(state().tabs[1].id);
    state().splitPane("right");

    state().closeTab(state().tabs[1].id);

    expect(numberOf(shownIn(state(), "main").tab)).toBe(1);
  });

  it("adds terminals to the focused pane and keeps what each pane shows", () => {
    state().splitPane("down");
    const [first, second] = panes();

    state().focusPane(first);
    state().addTab();

    expect(tabsIn(first)).toEqual([1, 3]);
    expect(numberOf(shownIn(state(), first).tab)).toBe(3);
    expect(numberOf(shownIn(state(), second).tab)).toBe(2);
  });

  it("moves the focus to the pane of a tab chosen elsewhere", () => {
    state().splitPane("right");

    state().selectTab(state().tabs[0].id);

    expect(panesOf(state()).focused).toBe(panes()[0]);
  });

  it("closes a pane with its last tab, and focuses the one left", () => {
    state().splitPane("right");

    state().closeTab(state().activeTabId as string);

    expect(panes()).toEqual(["main"]);
    expect(numberOf(state().activeTabId)).toBe(1);
  });

  it("picks the next tab of the same pane when one is closed", () => {
    state().addTab();
    state().splitPane("right");

    state().focusPane("main");
    state().closeTab(state().activeTabId as string);

    expect(numberOf(state().activeTabId)).toBe(1);
    expect(panes()).toHaveLength(2);
  });

  it("opens a file beside the terminals, which stay on view", () => {
    state().openFile("/code/api/a.ts");

    const [terminals, files] = panes();
    expect(panes()).toHaveLength(2);
    expect(numberOf(shownIn(state(), terminals).tab)).toBe(1);
    expect(shownIn(state(), terminals).file).toBeNull();
    expect(panesOf(state()).focused).toBe(files);
    expect(state().shownFile).toBe("/code/api/a.ts");
    expect(place(panesOf(state()).layout).panes[1].rect).toEqual({ left: 0.3, top: 0, width: 0.7, height: 1 });
  });

  it("opens the next file in the same pane of files, and goes to one that is already open", () => {
    state().openFile("/code/api/a.ts");
    const files = panes()[1];
    state().selectTab(state().tabs[0].id);

    state().openFile("/code/api/b.ts");

    expect(panes()).toHaveLength(2);
    expect(state().files.map((file) => file.paneId)).toEqual([files, files]);
    state().selectTab(state().tabs[0].id);
    state().openFile("/code/api/a.ts");
    expect(panes()).toHaveLength(2);
    expect(panesOf(state()).focused).toBe(files);
    expect(state().shownFile).toBe("/code/api/a.ts");
  });

  it.each([
    ["+", () => state().addTab()],
    ["a command", () => state().addCommandTab("claude\r")],
  ])("adds the terminal of %s to the terminals while a file has the focus", (_how, add) => {
    state().openFile("/code/api/a.ts");
    const [terminals, files] = panes();

    add();

    expect(panes()).toEqual([terminals, files]);
    expect(tabsIn(terminals)).toEqual([1, 2]);
    expect(panesOf(state()).focused).toBe(terminals);
    expect(shownIn(state(), files).file).toBe("/code/api/a.ts");
  });

  it("removes the pane of files with its last file, and gives the focus back to the terminal", () => {
    state().openFile("/code/api/a.ts");

    state().closeFile("/code/api/a.ts");

    expect(panes()).toEqual(["main"]);
    expect(numberOf(state().activeTabId)).toBe(1);
  });

  it("opens files above a terminal that is already on the right", () => {
    state().openFile("/code/api/a.ts");
    state().splitPane("down");
    const run = state().tabs[1];
    state().closeFile("/code/api/a.ts");

    state().openFile("/code/api/b.ts");

    const rounded = (share: number): number => Number(share.toFixed(3));
    const rects = place(panesOf(state()).layout).panes.map(({ rect }) => ({ ...rect, height: rounded(rect.height) }));
    expect(rects).toEqual([
      { left: 0, top: 0, width: 0.3, height: 1 },
      { left: 0.3, top: 0, width: 0.7, height: 0.7 },
      { left: 0.3, top: 0.7, width: 0.7, height: 0.3 },
    ]);
    expect(panesOf(state()).focused).toBe(panes()[1]);
    expect(panes()[2]).toBe(run.paneId);
    expect(numberOf(shownIn(state(), panes()[2]).tab)).toBe(2);
  });

  it("gives the files a column of their own beside terminals that are stacked", () => {
    state().splitPane("down");

    state().openFile("/code/api/a.ts");

    expect(place(panesOf(state()).layout).panes.map((pane) => pane.rect.width)).toEqual([0.3, 0.3, 0.7]);
  });

  it("keeps one pane for a file without terminals, and puts a new terminal to its left", () => {
    state().closeTab(state().activeTabId as string);
    state().openFile("/code/api/a.ts");
    expect(panes()).toHaveLength(1);
    const files = panes()[0];

    state().addTab();

    expect(panes()).toHaveLength(2);
    expect(panes()[1]).toBe(files);
    expect(numberOf(shownIn(state(), panes()[0]).tab)).toBe(2);
    expect(shownIn(state(), files).file).toBe("/code/api/a.ts");
  });

  it("gives the file the whole area when the last terminal is closed", () => {
    state().openFile("/code/api/a.ts");

    state().closeTab(state().tabs[0].id);

    expect(panes()).toHaveLength(1);
    expect(state().shownFile).toBe("/code/api/a.ts");
  });

  it.each([
    ["new", () => {}],
    [
      "already there",
      () => {
        state().openFile("/code/api/b.ts");
        state().selectTab(state().tabs[0].id);
      },
    ],
    [
      "holding the file already",
      () => {
        state().openFile("/code/api/a.ts");
        state().selectTab(state().tabs[0].id);
      },
    ],
  ])("restores a maximized terminal to show a file in a pane of files that is %s", (_pane, setUp) => {
    state().splitPane("right");
    setUp();
    state().toggleMaximized("main");

    state().openFile("/code/api/a.ts");

    expect(panesOf(state()).maximized).toBe(false);
  });

  it("maximizes a pane only while there is more than one", () => {
    state().toggleMaximized("main");
    expect(panesOf(state()).maximized).toBe(false);

    state().splitPane("right");
    state().toggleMaximized("main");
    expect(panesOf(state())).toMatchObject({ maximized: true, focused: "main" });

    state().closeTab(state().activeTabId as string);
    expect(panesOf(state()).maximized).toBe(false);
  });

  it("keeps each project's panes to itself", () => {
    state().splitPane("right");
    const api = state().activeWorkspaceId;
    state().addWorkspace("/code/web");
    state().addTab();
    expect(panes()).toEqual(["main"]);

    state().selectWorkspace(api);

    expect(panes()).toHaveLength(2);
    expect(numberOf(state().activeTabId)).toBe(2);
  });
});
