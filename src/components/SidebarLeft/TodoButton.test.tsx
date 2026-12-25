import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTodoStore } from "../../store/useTodoStore";
import { TodoButton } from "./TodoButton";

const ipc = vi.hoisted(() => ({ todoLoad: vi.fn(), todoSave: vi.fn() }));
vi.mock("../../lib/tauri", () => ipc);

const task = (id: string, done = false) => ({ id, text: id, done, workspaceId: null });
const card = () => screen.queryByRole("dialog", { name: "To do" });

describe("TodoButton", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useTodoStore.setState(useTodoStore.getInitialState());
    ipc.todoLoad.mockResolvedValue({ now: "ship it", tasks: [task("ship it"), task("call"), task("old", true)] });
  });

  it("counts what is pending and tells the task in hand, without being opened", async () => {
    render(<TodoButton />);

    const button = await screen.findByRole("button", { name: "To do, 2 pending" });
    expect(button).toHaveTextContent("2");
    expect(button).toHaveAttribute("title", "Now: ship it");
    expect(card()).not.toBeInTheDocument();
  });

  it("opens the list, and closes it with Escape, a click outside or itself", async () => {
    render(<TodoButton />);
    const button = await screen.findByRole("button", { name: "To do, 2 pending" });

    await userEvent.click(button);
    expect(card()).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(card()).not.toBeInTheDocument();

    await userEvent.click(button);
    await userEvent.click(document.body);
    expect(card()).not.toBeInTheDocument();

    await userEvent.click(button);
    await userEvent.click(button);
    expect(card()).not.toBeInTheDocument();
  });

  it("takes the keyboard when opened, and gives it back with Escape", async () => {
    render(
      <>
        <textarea aria-label="Terminal" />
        <TodoButton />
      </>,
    );
    const button = await screen.findByRole("button", { name: "To do, 2 pending" });
    const terminal = screen.getByRole("textbox", { name: "Terminal" });
    terminal.focus();

    // WebKit leaves the focus where it was on a clicked button, which `fireEvent` does too.
    fireEvent.click(button);
    expect(screen.getByRole("textbox", { name: "Add a task" })).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    expect(terminal).toHaveFocus();
  });

  it("shows no number with nothing pending", async () => {
    ipc.todoLoad.mockResolvedValue(null);
    render(<TodoButton />);
    await vi.waitFor(() => expect(useTodoStore.getState().loaded).toBe(true));

    expect(screen.getByRole("button", { name: "To do" })).toHaveTextContent("");
  });

  it("does not count the backlog", async () => {
    ipc.todoLoad.mockResolvedValue({ now: null, tasks: [{ id: "a", text: "later", done: false, workspaceId: null, column: "backlog" }] });
    render(<TodoButton />);
    await vi.waitFor(() => expect(useTodoStore.getState().loaded).toBe(true));

    expect(screen.getByRole("button", { name: "To do" })).toHaveTextContent("");
  });

  it("swaps the card for the board, and gives the keyboard back when Escape closes it", async () => {
    render(
      <>
        <textarea aria-label="Terminal" />
        <TodoButton />
      </>,
    );
    const button = await screen.findByRole("button", { name: "To do, 2 pending" });
    const terminal = screen.getByRole("textbox", { name: "Terminal" });
    const board = () => screen.queryByRole("dialog", { name: "Task board" });
    expect(board()).not.toBeInTheDocument();
    terminal.focus();

    // As WebKit, `fireEvent` leaves the focus where it was on a clicked button.
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Open board" }));
    expect(board()).toBeInTheDocument();
    expect(card()).not.toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    expect(board()).not.toBeInTheDocument();
    expect(terminal).toHaveFocus();
  });
});
