/** Where a task waits until it is done. */
export type TodoColumn = "backlog" | "today";

export interface TodoTask {
  id: string;
  text: string;
  done: boolean;
  /** The project it belongs to, taken from where it was started if it had none. */
  workspaceId: string | null;
  column: TodoColumn;
}

export interface Todo {
  /** The pending task being worked on. */
  now: string | null;
  tasks: TodoTask[];
}

function readTask(value: unknown): TodoTask[] {
  if (typeof value !== "object" || value === null) return [];
  const { id, text, done, workspaceId, column } = value as Partial<Record<keyof TodoTask, unknown>>;
  if (typeof id !== "string" || typeof text !== "string" || text.trim() === "" || typeof done !== "boolean") return [];
  return [{ id, text, done, workspaceId: typeof workspaceId === "string" ? workspaceId : null, column: column === "backlog" ? "backlog" : "today" }];
}

/** The card shows today's tasks and what is done, not the backlog. */
export const onCard = (task: TodoTask): boolean => task.done || task.column === "today";

/** Reads what was saved, which may be missing or edited by hand. */
export function parseTodo(saved: unknown): Todo {
  const fields = (typeof saved === "object" && saved !== null ? saved : {}) as Partial<Record<keyof Todo, unknown>>;
  const tasks = Array.isArray(fields.tasks) ? fields.tasks.flatMap(readTask) : [];
  return { now: tasks.find((task) => task.id === fields.now && !task.done && task.column === "today")?.id ?? null, tasks };
}
