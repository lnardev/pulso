import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TodoTask } from "../../lib/todo";
import { useAppStore } from "../../store/useAppStore";
import { useTodoStore } from "../../store/useTodoStore";
import { TodoBoard } from "./TodoBoard";

const ipc = vi.hoisted(() => ({ todoLoad: vi.fn(), todoSave: vi.fn() }));
vi.mock("../../lib/tauri", () => ipc);

const task = (text: string, rest: Partial<TodoTask> = {}): TodoTask => ({ id: text, text, done: false, workspaceId: null, column: "today", ...rest });
const saved = (...tasks: TodoTask[]) => ipc.todoLoad.mockResolvedValue({ now: null, tasks });
const open = async () => {
  await useTodoStore.getState().load();
  render(<TodoBoard onClose={() => {}} />);
};
const column = (name: string) => screen.getByRole("region", { name });
const cards = (name: string) => within(column(name)).queryAllByRole("checkbox").map((box) => box.getAttribute("aria-label"));
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const choose = (label: string, option: string) => userEvent.selectOptions(screen.getByRole("combobox", { name: label }), option);
const stored = () => useTodoStore.getState().list.tasks;
/** Two projects, `api` and `web`. */
const projects = () => {
  useAppStore.getState().addWorkspace("/code/api");
  useAppStore.getState().addWorkspace("/code/web");
  return useAppStore.getState().workspaces.map((workspace) => workspace.id);
};

describe("TodoBoard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useTodoStore.setState(useTodoStore.getInitialState());
    ipc.todoLoad.mockResolvedValue(null);
    ipc.todoSave.mockResolvedValue(undefined);
  });

  it("adds to Backlog and Today, moves between them, ticks into Done and removes", async () => {
    await open();
    await userEvent.type(screen.getByRole("textbox", { name: "Add a task to Backlog" }), "later{Enter}");
    await userEvent.type(screen.getByRole("textbox", { name: "Add a task to Today" }), "now{Enter}");
    expect([cards("Backlog"), cards("Today"), cards("Done")]).toEqual([["later"], ["now"], []]);

    await press("Move later to Today");
    await press("Move now to Backlog");
    expect([cards("Backlog"), cards("Today")]).toEqual([["now"], ["later"]]);

    await userEvent.click(screen.getByRole("checkbox", { name: "later" }));
    expect([cards("Today"), cards("Done")]).toEqual([[], ["later"]]);

    await press("Remove now");
    expect(cards("Backlog")).toEqual([]);
  });

  it("gives a task a project and takes it away", async () => {
    const [api] = projects();
    saved(task("ship it"));
    await open();

    await choose("Project of ship it", "api");
    expect(stored()[0].workspaceId).toBe(api);

    await choose("Project of ship it", "No project");
    expect(stored()[0].workspaceId).toBeNull();
  });

  it("shows one project at a time, and adds to it", async () => {
    const [api, web] = projects();
    saved(task("endpoint", { workspaceId: api }), task("page", { workspaceId: web }), task("loose"));
    await open();

    await choose("Show project", "api");
    expect(cards("Today")).toEqual(["endpoint"]);

    await userEvent.type(screen.getByRole("textbox", { name: "Add a task to Backlog" }), "docs{Enter}");
    expect(stored().at(-1)).toMatchObject({ text: "docs", column: "backlog", workspaceId: api });

    await choose("Show project", "All projects");
    expect(cards("Today")).toEqual(["endpoint", "page", "loose"]);
  });

  it("shows a task of an archived project without one, keeping what was saved", async () => {
    const [api] = projects();
    useAppStore.getState().archiveWorkspace(api);
    saved(task("endpoint", { workspaceId: api }));
    await open();

    expect(screen.getByRole("combobox", { name: "Project of endpoint" })).toHaveDisplayValue("No project");
    expect(screen.queryByRole("option", { name: "api" })).not.toBeInTheDocument();
    await press("Move endpoint to Backlog");
    expect(stored()[0].workspaceId).toBe(api);
  });

  it("goes back to all projects when the one shown is gone", async () => {
    const [api, web] = projects();
    saved(task("endpoint", { workspaceId: api }), task("page", { workspaceId: web }));
    await open();
    await choose("Show project", "api");

    act(() => useAppStore.getState().archiveWorkspace(api));

    expect(screen.getByRole("combobox", { name: "Show project" })).toHaveDisplayValue("All projects");
    expect(cards("Today")).toEqual(["endpoint", "page"]);
  });

  it("clears only the done tasks on show", async () => {
    const [api, web] = projects();
    saved(task("endpoint", { workspaceId: api, done: true }), task("page", { workspaceId: web, done: true }), task("open", { workspaceId: api }));
    await open();
    await choose("Show project", "api");

    await press("Clear done");

    expect(stored().map((entry) => entry.text)).toEqual(["page", "open"]);
  });

  it("does not add while an accent is still being composed", async () => {
    await open();
    const input = screen.getByRole("textbox", { name: "Add a task to Today" });
    fireEvent.change(input, { target: { value: "revisi" } });

    fireEvent.keyDown(input, { key: "Enter", isComposing: true });

    expect(stored()).toEqual([]);
    expect(input).toHaveValue("revisi");
  });

  it("says why the list cannot be read, and takes nothing", async () => {
    ipc.todoLoad.mockRejectedValue("invalid todo.json");
    await open();

    expect(screen.getByRole("alert")).toHaveTextContent("invalid todo.json");
    for (const input of screen.getAllByRole("textbox")) expect(input).toBeDisabled();
  });
});
