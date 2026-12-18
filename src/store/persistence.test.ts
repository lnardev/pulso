import { beforeEach, describe, expect, it, vi } from "vitest";
import { openFirstSession, startConfigSync } from "./persistence";
import { useAppStore } from "./useAppStore";

const { configLoad, configSave } = vi.hoisted(() => ({ configLoad: vi.fn(), configSave: vi.fn(async () => {}) }));
vi.mock("../lib/tauri", () => ({ configLoad, configSave }));

const saved = { workspaces: [{ id: "w1", name: "api", path: "/code/api", archived: false }], ide: "zed", shell: null };

describe("config sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
  });

  it("applies the saved configuration and writes later changes back whole", async () => {
    configLoad.mockResolvedValue(saved);
    const stop = await startConfigSync();
    expect(configSave).not.toHaveBeenCalled();

    useAppStore.getState().addWorkspace("/code/web");

    expect(configSave).toHaveBeenCalledWith({
      workspaces: [saved.workspaces[0], expect.objectContaining({ name: "web", path: "/code/web" })],
      ide: "zed",
      shell: null,
    });
    stop();
  });

  it("never writes over a configuration it could not load", async () => {
    configLoad.mockRejectedValue("invalid config.json");
    await startConfigSync();

    useAppStore.getState().addWorkspace("/code/web");

    expect(configSave).not.toHaveBeenCalled();
    expect(useAppStore.getState().notice).toContain("invalid config.json");
  });
});

describe("first session", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  it.each([
    ["the first workspace that is not archived", [true, false], "w1"],
    ["the Home group when there is none", [true], null],
  ])("opens in %s", (_label, archived, expected) => {
    const workspaces = archived.map((isArchived, i) => ({ id: `w${i}`, name: "n", path: `/p${i}`, archived: isArchived }));
    useAppStore.setState({ workspaces });

    openFirstSession();

    expect(useAppStore.getState().tabs).toEqual([expect.objectContaining({ workspaceId: expected })]);
  });
});
