import { create } from "zustand";
import { todoLoad, todoSave } from "../lib/tauri";
import { parseTodo, type Todo, type TodoColumn, type TodoTask } from "../lib/todo";
import { useAppStore } from "./useAppStore";

interface TodoState {
  list: Todo;
  /** Until the file has been read nothing is changed, so that one that cannot be read is not written over. */
  loaded: boolean;
  error: string | null;
  load: () => Promise<void>;
  add: (text: string, column?: TodoColumn, workspaceId?: string | null) => void;
  move: (id: string, column: TodoColumn) => void;
  toggle: (id: string) => void;
  remove: (id: string) => void;
  /** Takes up a task, leaving the one before. */
  start: (id: string, workspaceId: string | null) => void;
  stop: () => void;
  assign: (id: string, workspaceId: string | null) => void;
  /** Of one project, or of all of them. */
  clearDone: (workspaceId?: string) => void;
}

/** A task keeps its project while that is open; otherwise it takes the one it is started in, if any. */
const projectOnStart = (own: string | null, startedIn: string | null): string | null =>
  useAppStore.getState().workspaces.some((workspace) => workspace.id === own && !workspace.archived) ? own : (startedIn ?? own);

/** The read under way, so that the file is read once. */
let reading: Promise<void> | null = null;

export const useTodoStore = create<TodoState>()((set, get) => {
  const change = (edit: (list: Todo) => Todo): void => {
    if (!get().loaded) return;
    const edited = edit(get().list);
    // A task that is done or gone is not being worked on.
    const list = parseTodo(edited);
    set({ list, error: null });
    todoSave(list).catch((failure: unknown) => set({ error: `The list could not be saved. ${String(failure)}` }));
  };
  const changeTasks = (edit: (tasks: TodoTask[]) => TodoTask[]): void => change((list) => ({ ...list, tasks: edit(list.tasks) }));
  const read = async (): Promise<void> => {
    try {
      set({ list: parseTodo(await todoLoad()), loaded: true, error: null });
    } catch (failure) {
      set({ error: `The list could not be read, so it cannot be changed. ${String(failure)}` });
    }
  };

  return {
    list: { now: null, tasks: [] },
    loaded: false,
    error: null,
    load: () => {
      if (get().loaded) return Promise.resolve();
      reading ??= read().finally(() => (reading = null));
      return reading;
    },
    add: (text, column = "today", workspaceId = null) => {
      const written = text.trim();
      if (written !== "") changeTasks((tasks) => [...tasks, { id: crypto.randomUUID(), text: written, done: false, workspaceId, column }]);
    },
    move: (id, column) => changeTasks((tasks) => tasks.map((task) => (task.id === id ? { ...task, column } : task))),
    toggle: (id) => changeTasks((tasks) => tasks.map((task) => (task.id === id ? { ...task, done: !task.done } : task))),
    remove: (id) => changeTasks((tasks) => tasks.filter((task) => task.id !== id)),
    start: (id, workspaceId) =>
      change((list) => ({ now: id, tasks: list.tasks.map((task) => (task.id === id ? { ...task, column: "today", workspaceId: projectOnStart(task.workspaceId, workspaceId) } : task)) })),
    stop: () => change((list) => ({ ...list, now: null })),
    assign: (id, workspaceId) => changeTasks((tasks) => tasks.map((task) => (task.id === id ? { ...task, workspaceId } : task))),
    clearDone: (workspaceId) => changeTasks((tasks) => tasks.filter((task) => !task.done || (workspaceId !== undefined && task.workspaceId !== workspaceId))),
  };
});
