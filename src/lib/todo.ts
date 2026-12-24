export interface TodoTask {
  id: string;
  text: string;
  done: boolean;
  /** Where it was last started, to go back there. */
  workspaceId: string | null;
}

export interface Todo {
  /** The pending task being worked on. */
  now: string | null;
  tasks: TodoTask[];
}

function readTask(value: unknown): TodoTask[] {
  if (typeof value !== "object" || value === null) return [];
  const { id, text, done, workspaceId } = value as Partial<Record<keyof TodoTask, unknown>>;
  if (typeof id !== "string" || typeof text !== "string" || text.trim() === "" || typeof done !== "boolean") return [];
  return [{ id, text, done, workspaceId: typeof workspaceId === "string" ? workspaceId : null }];
}

/** Reads what was saved, which may be missing or edited by hand. */
export function parseTodo(saved: unknown): Todo {
  const fields = (typeof saved === "object" && saved !== null ? saved : {}) as Partial<Record<keyof Todo, unknown>>;
  const tasks = Array.isArray(fields.tasks) ? fields.tasks.flatMap(readTask) : [];
  return { now: tasks.find((task) => task.id === fields.now && !task.done)?.id ?? null, tasks };
}
