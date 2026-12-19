import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { TabBar } from "./TabBar";

describe("TabBar", () => {
  beforeEach(() => {
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.getState().addTab();
  });

  it("adds a tab with + and closes it with its close button", async () => {
    const user = userEvent.setup();
    render(<TabBar />);

    await user.click(screen.getByRole("button", { name: "New terminal" }));
    expect(screen.getAllByRole("tab")).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Close Terminal 2" }));
    expect(screen.getAllByRole("tab")).toHaveLength(1);
  });

  it("shows the shell title and falls back to the tab number when it is empty", () => {
    const [{ id }] = useAppStore.getState().tabs;
    useAppStore.getState().setTabTitle(id, "~/Projects/pulso");
    const { rerender } = render(<TabBar />);
    expect(screen.getByRole("tab")).toHaveTextContent("~/Projects/pulso");

    useAppStore.getState().setTabTitle(id, "");
    rerender(<TabBar />);
    expect(screen.getByRole("tab")).toHaveTextContent("Terminal 1");
  });

  it("flags an exited session", () => {
    useAppStore.getState().markExited(useAppStore.getState().tabs[0].id);
    render(<TabBar />);
    expect(screen.getByRole("img", { name: "Process exited" })).toBeInTheDocument();
  });

  it("lists the open files after the terminals and brings either to the front", async () => {
    const user = userEvent.setup();
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
    useAppStore.getState().openFile("/code/api/notes.md");
    render(<TabBar />);
    const tab = (name: string) => screen.getByRole("tab", { name });

    expect(screen.getAllByRole("tab").map((entry) => entry.textContent)).toEqual(["Terminal 2", "notes.md"]);
    expect(tab("notes.md")).toHaveAttribute("aria-selected", "true");
    expect(tab("Terminal 2")).toHaveAttribute("aria-selected", "false");

    await user.click(tab("Terminal 2"));
    expect(useAppStore.getState().shownFile).toBeNull();
    await user.click(tab("notes.md"));
    expect(useAppStore.getState().shownFile).toBe("/code/api/notes.md");

    await user.click(screen.getByRole("button", { name: "Close notes.md" }));
    expect(screen.queryByRole("tab", { name: "notes.md" })).not.toBeInTheDocument();
  });
});
