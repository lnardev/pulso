import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../store/useAppStore";
import { confirmAndArchive, confirmAndClose } from "./confirmAndArchive";

const ipc = vi.hoisted(() => ({
  confirmArchive: vi.fn(async () => true),
  confirmClose: vi.fn(async () => true),
  confirmCloseUnsaved: vi.fn(async () => true),
}));
vi.mock("./tauri", () => ipc);

describe("closing a workspace", () => {
  const state = () => useAppStore.getState();
  const id = (): string => state().workspaces[0].id;

  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    state().addWorkspace("/code/api");
    state().addTab();
    state().markExited(state().tabs[0].id);
    state().openFile("/code/api/a.ts");
  });

  it("takes a workspace with nothing to lose away without asking", async () => {
    await confirmAndClose(id(), "api");

    expect(ipc.confirmCloseUnsaved).not.toHaveBeenCalled();
    expect(state().workspaces).toEqual([]);
  });

  it.each([
    ["archives", confirmAndArchive, () => state().workspaces[0]?.archived],
    ["closes", confirmAndClose, () => state().workspaces.length === 0],
  ])("asks before it %s a workspace with unsaved changes, and stays as it was on a no", async (_verb, close, done) => {
    state().setDraft("/code/api/a.ts", { text: "typed", saved: "", modified: 1 });
    ipc.confirmCloseUnsaved.mockResolvedValueOnce(false);

    await close(id(), "api");
    expect(ipc.confirmCloseUnsaved).toHaveBeenCalledWith("a.ts");
    expect(done()).toBeFalsy();
    expect(state().drafts).not.toEqual({});

    await close(id(), "api");
    expect(done()).toBeTruthy();
    expect(state().drafts).toEqual({});
  });

  it("counts the files when several have unsaved changes", async () => {
    state().openFile("/code/api/b.ts");
    state().setDraft("/code/api/a.ts", { text: "x", saved: "", modified: 1 });
    state().setDraft("/code/api/b.ts", { text: "y", saved: "", modified: 1 });

    await confirmAndClose(id(), "api");

    expect(ipc.confirmCloseUnsaved).toHaveBeenCalledWith("2 files of api");
  });
});
