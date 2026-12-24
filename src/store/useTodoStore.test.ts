import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTodoStore } from "./useTodoStore";

const ipc = vi.hoisted(() => ({ todoLoad: vi.fn(), todoSave: vi.fn() }));
vi.mock("../lib/tauri", () => ipc);

const state = () => useTodoStore.getState();
const texts = () => state().list.tasks.map((task) => task.text);
const loadWith = async (...names: string[]) => {
  await state().load();
  for (const name of names) state().add(name);
  return state().list.tasks.map((task) => task.id);
};

describe("useTodoStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useTodoStore.setState(useTodoStore.getInitialState());
    ipc.todoLoad.mockResolvedValue(null);
    ipc.todoSave.mockResolvedValue(undefined);
  });

  it("starts empty without a file, and saves what is added, ticked and removed", async () => {
    const [first, second] = await loadWith("  ship it  ", "call");
    state().toggle(first);
    state().remove(second);

    expect(state().list).toEqual({ now: null, tasks: [{ id: first, text: "ship it", done: true, workspaceId: null }] });
    expect(ipc.todoSave).toHaveBeenLastCalledWith(state().list);
    expect(ipc.todoSave).toHaveBeenCalledTimes(4);
  });

  it("is on one task at a time, remembering where it was started", async () => {
    const [first, second] = await loadWith("a", "b");
    state().start(first, "w1");
    state().start(second, "w2");

    expect(state().list.now).toBe(second);
    expect(state().list.tasks.map((task) => task.workspaceId)).toEqual(["w1", "w2"]);

    state().stop();
    expect(state().list.now).toBeNull();
  });

  it.each(["toggle", "remove"] as const)("is on nothing once the current task is gone by %s", async (action) => {
    const [first] = await loadWith("a");
    state().start(first, null);

    state()[action](first);

    expect(state().list.now).toBeNull();
  });

  it("keeps what is done until it is cleared", async () => {
    const [first] = await loadWith("a", "b");
    state().toggle(first);
    expect(texts()).toEqual(["a", "b"]);

    state().clearDone();

    expect(texts()).toEqual(["b"]);
  });

  it("adds no empty task", async () => {
    await loadWith("   ");

    expect(texts()).toEqual([]);
    expect(ipc.todoSave).not.toHaveBeenCalled();
  });

  it("changes and saves nothing when the file cannot be read, and says why", async () => {
    ipc.todoLoad.mockRejectedValue("invalid todo.json");
    await loadWith("lost?");

    expect(state().error).toContain("invalid todo.json");
    expect(texts()).toEqual([]);
    expect(ipc.todoSave).not.toHaveBeenCalled();
  });

  it("says when the list cannot be saved", async () => {
    ipc.todoSave.mockRejectedValue("disk full");
    await loadWith("a");

    await vi.waitFor(() => expect(state().error).toContain("disk full"));
  });

  it("reads the file once, however often it is asked", async () => {
    await Promise.all([state().load(), state().load()]);
    await state().load();

    expect(ipc.todoLoad).toHaveBeenCalledTimes(1);
  });
});
