import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "./useAppStore";
import { useTodoStore } from "./useTodoStore";

const ipc = vi.hoisted(() => ({ todoLoad: vi.fn(), todoSave: vi.fn() }));
vi.mock("../lib/tauri", () => ipc);

const state = () => useTodoStore.getState();
const workspace = (id: string, archived = false) => ({ id, name: id, path: `/code/${id}`, archived });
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
    useAppStore.setState({ workspaces: [workspace("w1"), workspace("w2"), workspace("w9"), workspace("old", true)] });
    ipc.todoLoad.mockResolvedValue(null);
    ipc.todoSave.mockResolvedValue(undefined);
  });

  it("starts empty without a file, and saves what is added, ticked and removed", async () => {
    const [first, second] = await loadWith("  ship it  ", "call");
    state().toggle(first);
    state().remove(second);

    expect(state().list).toEqual({ now: null, tasks: [{ id: first, text: "ship it", done: true, workspaceId: null, column: "today" }] });
    expect(ipc.todoSave).toHaveBeenLastCalledWith(state().list);
    expect(ipc.todoSave).toHaveBeenCalledTimes(4);
  });

  it("is on one task at a time, remembering where it was started", async () => {
    const [first, second] = await loadWith("a", "b");
    state().start(first, "w1");
    state().start(second, "w2");

    expect(state().list.now).toBe(second);
    expect(state().list.tasks.map((task) => task.workspaceId)).toEqual(["w1", "w2"]);

    state().start(first, "w9");
    expect(state().list.tasks[0].workspaceId).toBe("w1");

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

  it("adds to a column and a project, and moves between columns", async () => {
    await state().load();
    state().add("later", "backlog", "w1");
    const [{ id }] = state().list.tasks;
    expect(state().list.tasks[0]).toMatchObject({ column: "backlog", workspaceId: "w1" });

    state().start(id, "w2");
    expect(state().list).toMatchObject({ now: id, tasks: [{ column: "today", workspaceId: "w1" }] });

    state().move(id, "backlog");
    expect(state().list).toMatchObject({ now: null, tasks: [{ column: "backlog" }] });
    expect(ipc.todoSave).toHaveBeenLastCalledWith(state().list);

    state().toggle(id);
    state().toggle(id);
    expect(state().list.tasks[0]).toMatchObject({ done: false, column: "backlog" });
  });

  it("moves nothing before the file is read", () => {
    state().move("a", "today");

    expect(ipc.todoSave).not.toHaveBeenCalled();
  });

  it.each(["old", "deleted"])("takes the project it is started in when its own, %j, is not open", async (gone) => {
    await state().load();
    state().add("a", "today", gone);
    const [{ id }] = state().list.tasks;

    state().start(id, null);
    expect(state().list.tasks[0].workspaceId).toBe(gone);

    state().start(id, "w1");
    expect(state().list.tasks[0].workspaceId).toBe("w1");
  });
});
