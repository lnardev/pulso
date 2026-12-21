import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { diffKey } from "../../lib/changes";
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

  it("flags an exited session", () => {
    useAppStore.getState().markExited(useAppStore.getState().tabs[0].id);
    render(<TabBar />);
    expect(screen.getByRole("img", { name: "Process exited" })).toBeInTheDocument();
  });

  it("flags a file with changes that are not saved", () => {
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
    useAppStore.getState().openFile("/code/api/a.ts");
    useAppStore.getState().setDraft("/code/api/a.ts", { text: "typed", saved: "", modified: 1 });
    render(<TabBar />);

    expect(screen.getByRole("img", { name: "Unsaved changes" })).toBeInTheDocument();
  });

  it("lists the open files after the terminals and brings either to the front", async () => {
    const user = userEvent.setup();
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
    useAppStore.getState().openFile("/code/api/notes.md");
    render(<TabBar />);
    const tab = (name: string) => screen.getByRole("tab", { name });

    expect(screen.getAllByRole("tab").map((entry) => entry.textContent)).toEqual(["Terminal 1", "notes.md"]);
    expect(tab("notes.md")).toHaveAttribute("aria-selected", "true");
    expect(tab("Terminal 1")).toHaveAttribute("aria-selected", "false");

    await user.click(tab("Terminal 1"));
    expect(useAppStore.getState().shownFile).toBeNull();
    await user.click(tab("notes.md"));
    expect(useAppStore.getState().shownFile).toBe("/code/api/notes.md");

    await user.click(screen.getByRole("button", { name: "Close notes.md" }));
    expect(screen.queryByRole("tab", { name: "notes.md" })).not.toBeInTheDocument();
  });

  it("names a diff tab after its file, with the whole path as its title", () => {
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().openFile(diffKey("src/a.ts", "staged"));
    render(<TabBar />);

    expect(screen.getByRole("tab", { name: "a.ts" })).toHaveAttribute("title", "src/a.ts (staged)");
  });

  it("draws a terminal with the prompt icon, sized to its name, and shows its close button only on hover", () => {
    render(<TabBar />);
    const tab = screen.getByRole("tab", { name: "Terminal 1" });
    const frame = tab.parentElement as HTMLElement;

    expect(tab.querySelector(".lucide-terminal")).not.toBeNull();
    expect(frame.className).not.toMatch(/(^|\s)w-\d/);
    expect(screen.getByRole("button", { name: "Close Terminal 1" }).className).toContain("opacity-0");
  });
});
