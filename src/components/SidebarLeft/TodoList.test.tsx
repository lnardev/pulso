import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { useTodoStore } from "../../store/useTodoStore";
import { TodoList } from "./TodoList";

const ipc = vi.hoisted(() => ({ todoLoad: vi.fn(), todoSave: vi.fn() }));
vi.mock("../../lib/tauri", () => ipc);

/** As the button that opens it does: read first, then shown. */
const open = async () => {
  await useTodoStore.getState().load();
  render(<TodoList onOpenBoard={() => {}} />);
};
const field = () => screen.findByRole("textbox", { name: "Add a task" });
const write = async (text: string) => userEvent.type(await field(), `${text}{Enter}`);
const now = () => screen.queryByRole("group", { name: "Now" });
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

describe("TodoList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useTodoStore.setState(useTodoStore.getInitialState());
    ipc.todoLoad.mockResolvedValue(null);
    ipc.todoSave.mockResolvedValue(undefined);
  });

  it("adds with Enter, ticks and removes, counting what is done", async () => {
    await open();
    await write("ship it");
    await write("call");
    expect(await field()).toHaveValue("");

    await userEvent.click(screen.getByRole("checkbox", { name: "ship it" }));
    expect(screen.getByRole("dialog", { name: "To do" })).toHaveTextContent("1 of 2");
    expect(screen.getByRole("progressbar", { name: "Tasks done" })).toHaveAttribute("aria-valuenow", "50");
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["call", "ship it"]);

    await press("Remove call");
    expect(screen.queryByRole("checkbox", { name: "call" })).not.toBeInTheDocument();
  });

  it("puts the task being worked on apart, and takes it back when pressed again", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    const [api] = useAppStore.getState().workspaces;
    useAppStore.getState().selectWorkspace(api.id);
    await open();
    await write("ship it");

    await press("ship it");
    expect(within(now() as HTMLElement).getByRole("checkbox", { name: "ship it" })).toBeInTheDocument();

    useAppStore.getState().selectWorkspace(null);
    await press("Go to api");
    expect(useAppStore.getState().activeWorkspaceId).toBe(api.id);

    await press("ship it");
    expect(now()).not.toBeInTheDocument();
  });

  it("offers to clear what is done only when there is some", async () => {
    await open();
    await write("ship it");
    expect(screen.queryByRole("button", { name: "Clear done" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("checkbox", { name: "ship it" }));
    await press("Clear done");

    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("does not add while an accent is still being composed", async () => {
    await open();
    const input = await field();
    fireEvent.change(input, { target: { value: "revisi" } });

    fireEvent.keyDown(input, { key: "Enter", isComposing: true });

    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(input).toHaveValue("revisi");
  });

  it("says why the list cannot be read, and takes nothing", async () => {
    ipc.todoLoad.mockRejectedValue("invalid todo.json");
    await open();

    expect(await screen.findByRole("alert")).toHaveTextContent("invalid todo.json");
    expect(await field()).toBeDisabled();
  });

  it("leaves the backlog out of the card and its count, but not what is done", async () => {
    const task = (text: string, column: string, done = false) => ({ id: text, text, done, workspaceId: null, column });
    ipc.todoLoad.mockResolvedValue({ now: null, tasks: [task("today", "today"), task("later", "backlog"), task("shipped", "backlog", true)] });
    await open();

    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["today", "shipped"]);
    expect(screen.getByRole("dialog", { name: "To do" })).toHaveTextContent("1 of 2");
  });

  it("counts nothing when all there is waits in the backlog", async () => {
    ipc.todoLoad.mockResolvedValue({ now: null, tasks: [{ id: "a", text: "later", done: false, workspaceId: null, column: "backlog" }] });
    await open();

    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "To do" })).not.toHaveTextContent(" of ");
  });

  it.each([
    [0, "Open board"],
    [2, "Backlog · 2 — Open board"],
  ])("with %i waiting in the backlog, offers %j", async (waiting, name) => {
    const task = (id: string, done: boolean) => ({ id, text: id, done, workspaceId: null, column: "backlog" });
    ipc.todoLoad.mockResolvedValue({ now: null, tasks: [...Array.from({ length: waiting }, (_, index) => task(`later ${index}`, false)), task("shipped", true)] });
    await open();

    expect(screen.getByRole("button", { name: /Open board/ })).toHaveAccessibleName(name);
  });
});
