import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../store/useAppStore";
import { confirmAndCloseFile } from "./confirmAndCloseFile";

const ipc = vi.hoisted(() => ({ confirmCloseUnsaved: vi.fn(async () => true) }));
vi.mock("./tauri", () => ipc);

describe("confirmAndCloseFile", () => {
  const path = "/code/api/a.ts";
  const open = (): string[] => useAppStore.getState().files.map((file) => file.path);

  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
    useAppStore.getState().openFile(path);
  });

  it("closes a saved file without asking", async () => {
    await confirmAndCloseFile(path);

    expect(ipc.confirmCloseUnsaved).not.toHaveBeenCalled();
    expect(open()).toEqual([]);
  });

  it("asks before dropping changes that are not saved, and keeps the file open on a no", async () => {
    useAppStore.getState().setDraft(path, { text: "typed", saved: "", modified: 1 });
    ipc.confirmCloseUnsaved.mockResolvedValueOnce(false);

    await confirmAndCloseFile(path);
    expect(ipc.confirmCloseUnsaved).toHaveBeenCalledWith("a.ts");
    expect(open()).toEqual([path]);

    await confirmAndCloseFile(path);
    expect(open()).toEqual([]);
  });
});
