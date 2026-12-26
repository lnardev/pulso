import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../store/useAppStore";
import { startAgentAlerts } from "./agentAlerts";
import type { AgentState } from "./tauri";

const sounds = vi.hoisted(() => ({ playSound: vi.fn() }));
vi.mock("./sounds", () => sounds);

const alerts = () => useAppStore.getState().alerts.map((alert) => alert.text);
const report = (state: AgentState | null) => useAppStore.getState().setAgents(state ? [{ sessionId: "s1", agent: "claude", state }] : []);
const settle = () => vi.advanceTimersByTime(3_000);
let stop = () => {};
let watched = "";

describe("agent alerts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
    watched = useAppStore.getState().tabs[0].id;
    useAppStore.getState().setSession(watched, "s1");
    // Another terminal is in front, so the agent's is not being looked at.
    useAppStore.getState().addTab();
    stop = startAgentAlerts();
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("says once that an agent needs you, even in the terminal in front", () => {
    useAppStore.getState().selectTab(watched);
    report("working");
    report("blocked");
    report("blocked");

    expect(alerts()).toEqual(["api · claude needs you"]);
    expect(sounds.playSound.mock.calls).toEqual([["needs"]]);
  });

  it("says an agent finished once it has stayed quiet", () => {
    report("working");
    report("idle");
    expect(alerts()).toEqual([]);

    settle();

    expect(alerts()).toEqual(["api · claude finished"]);
    expect(sounds.playSound.mock.calls).toEqual([["done"]]);
  });

  it("says nothing about a terminal on screen in a pane without the focus", () => {
    useAppStore.getState().selectTab(watched);
    useAppStore.getState().splitPane("right");

    report("working");
    report("idle");
    settle();

    expect(alerts()).toEqual([]);
  });

  it("says nothing when the pause was only a pause", () => {
    report("working");
    report("idle");
    report("working");
    settle();
    expect(alerts()).toEqual([]);
  });

  it("says nothing about an agent finishing in front of you", () => {
    useAppStore.getState().selectTab(watched);
    report("working");
    report("idle");
    settle();
    expect(alerts()).toEqual([]);
  });

  it("does say it when the window is not focused", () => {
    useAppStore.getState().selectTab(watched);
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    report("working");
    report("idle");
    settle();
    expect(alerts()).toEqual(["api · claude finished"]);
  });

  it("counts an agent that exits while working as finished, unless its terminal was closed", () => {
    report("working");
    report(null);
    settle();
    expect(alerts()).toEqual(["api · claude finished"]);

    report("working");
    useAppStore.getState().closeTab(watched);
    report(null);
    settle();
    expect(alerts()).toHaveLength(1);
  });

  it("keeps the note but stays silent with sounds off", () => {
    useAppStore.getState().setPreferences({ playSounds: false });
    report("blocked");
    expect(alerts()).toHaveLength(1);
    expect(sounds.playSound).not.toHaveBeenCalled();
  });

  it("says an agent finished when a maximized file covers its terminal", () => {
    useAppStore.getState().selectTab(watched);
    useAppStore.getState().openFile("/code/api/a.md");
    useAppStore.getState().toggleMaximized(useAppStore.getState().files[0].paneId as string);

    report("working");
    report("idle");
    settle();

    expect(alerts()).toEqual(["api · claude finished"]);
  });
});
