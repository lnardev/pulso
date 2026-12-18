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
