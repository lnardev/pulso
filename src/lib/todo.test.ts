import { describe, expect, it } from "vitest";
import { parseTodo } from "./todo";

const task = (id: string, done = false, workspaceId: string | null = null) => ({ id, text: id, done, workspaceId });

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
});
