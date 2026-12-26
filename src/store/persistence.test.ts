import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_APPEARANCE } from "../lib/appearance";
import { DEFAULT_PREFERENCES } from "../lib/preferences";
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
      appearance: DEFAULT_APPEARANCE,
      preferences: DEFAULT_PREFERENCES,
      machines: [],
    });
    stop();
  });

  it("keeps which project a worktree belongs to", async () => {
    const worktree = { id: "w2", name: "fix", path: "/code/api.worktrees/fix", archived: false, worktreeOf: "w1" };
    configLoad.mockResolvedValue({ ...saved, workspaces: [...saved.workspaces, worktree] });
    const stop = await startConfigSync();

    useAppStore.getState().addWorkspace("/code/web", "w1");

    expect(configSave).toHaveBeenCalledWith(
      expect.objectContaining({ workspaces: [saved.workspaces[0], worktree, expect.objectContaining({ path: "/code/web", worktreeOf: "w1" })] }),
    );
    stop();
  });

  it("writes the machines it is told about", async () => {
    configLoad.mockResolvedValue(saved);
    const stop = await startConfigSync();
    expect(useAppStore.getState().machines).toEqual([]);

    useAppStore.getState().addMachine("leo@nas", "leo@nas", null);

    expect(configSave).toHaveBeenCalledWith(expect.objectContaining({ machines: [{ id: expect.any(String), name: "leo@nas", destination: "leo@nas", port: null }] }));
    stop();
  });

  it("keeps the unread mark of the project it opens a terminal in at start", async () => {
    configLoad.mockResolvedValue({ ...saved, workspaces: [{ ...saved.workspaces[0], unread: true }] });
    const stop = await startConfigSync();

    openFirstSession();

    expect(useAppStore.getState().tabs).toEqual([expect.objectContaining({ workspaceId: "w1" })]);
    expect(useAppStore.getState().workspaces[0].unread).toBe(true);
    expect(configSave).not.toHaveBeenCalled();
    stop();
  });

  it("reads the saved appearance and writes its changes", async () => {
    configLoad.mockResolvedValue({ ...saved, appearance: { mode: "light", fontSize: 99 } });
    const stop = await startConfigSync();
    expect(useAppStore.getState().appearance).toEqual({ ...DEFAULT_APPEARANCE, theme: "light", fontSize: 32 });

    useAppStore.getState().setAppearance({ theme: "zinc", zoom: 10 });

    expect(configSave).toHaveBeenCalledWith(expect.objectContaining({ appearance: { ...DEFAULT_APPEARANCE, theme: "zinc", fontSize: 32, zoom: 50 } }));
    stop();
  });

  it("reads the saved preferences and writes their changes", async () => {
    configLoad.mockResolvedValue({ ...saved, preferences: { optionKey: "alt" } });
    const stop = await startConfigSync();
    expect(useAppStore.getState().preferences).toEqual({ optionKey: "alt", playSounds: true, filesInPulso: true, foldedSections: [] });

    useAppStore.getState().setPreferences({ playSounds: false });

    expect(configSave).toHaveBeenCalledWith(expect.objectContaining({ preferences: { optionKey: "alt", playSounds: false, filesInPulso: true, foldedSections: [] } }));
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
