import { beforeEach, describe, expect, it } from "vitest";
import { paneIds } from "../lib/panes";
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

  it("opens a file in the focused pane, and goes to it wherever it already is", () => {
    state().splitPane("right");
    const second = panes()[1];
    state().openFile("/code/api/a.ts");
    state().focusPane("main");
    expect(state().shownFile).toBeNull();
    expect(shownIn(state(), second).file).toBe("/code/api/a.ts");

    state().openFile("/code/api/a.ts");

    expect(panesOf(state()).focused).toBe(second);
    expect(state().shownFile).toBe("/code/api/a.ts");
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
