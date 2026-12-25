import { describe, expect, it } from "vitest";
import { parseTodo } from "./todo";

const task = (id: string, done = false, workspaceId: string | null = null, column = "today") => ({ id, text: id, done, workspaceId, column });

describe("the to do list", () => {
  it("reads what was saved, leaving out what is not a task", () => {
    const saved = { now: "b", tasks: [task("a", true), task("b", false, "w1"), null, { id: 1, text: "c", done: false }, { id: "d", text: "  ", done: false }] };

    expect(parseTodo(saved)).toEqual({ now: "b", tasks: [task("a", true), task("b", false, "w1")] });
  });

  it.each(["gone", "a", 4])("is on no task when told %j, which is not a pending one", (now) => {
    expect(parseTodo({ now, tasks: [task("a", true)] }).now).toBeNull();
  });

  it.each([null, "text", { tasks: "no" }])("reads %j as an empty list", (saved) => {
    expect(parseTodo(saved)).toEqual({ now: null, tasks: [] });
  });

  it.each([undefined, "review", 3])("puts a task with column %j in today, keeping the rest", (column) => {
    const saved = { now: null, tasks: [{ id: "a", text: "a", done: true, workspaceId: "w1", column }] };

    expect(parseTodo(saved).tasks).toEqual([task("a", true, "w1", "today")]);
  });

  it("is on no task that is in the backlog", () => {
    expect(parseTodo({ now: "a", tasks: [task("a", false, null, "backlog")] })).toEqual({ now: null, tasks: [task("a", false, null, "backlog")] });
  });
});
