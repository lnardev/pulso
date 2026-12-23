import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseDiff } from "../../../lib/changes";
import { useAppStore } from "../../../store/useAppStore";
import { DiffCode } from "./DiffCode";

const LINES = parseDiff("@@ -1 +1 @@\n-const a = 1;\n+const a = 2;\n");
const row = (kind: string) => document.querySelector(`[data-line="${kind}"]`);
const code = () => document.querySelector("pre") as HTMLPreElement;

describe("DiffCode", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  it("puts the line numbers and the marker in columns of their own", () => {
    render(<DiffCode lines={LINES} path="a.ts" />);

    const [oldNo, newNo, marker] = Array.from(row("add")?.children ?? []);
    expect(oldNo).toBeEmptyDOMElement();
    expect(newNo).toHaveTextContent("1");
    expect(marker).toHaveTextContent("+");
    for (const column of [oldNo, newNo, marker]) expect(column).toHaveClass("select-none");
    expect(row("del")?.children[0]).toHaveTextContent("1");
  });

  it("deepens the colour of what changed inside a line", () => {
    render(<DiffCode lines={LINES} path="a.ts" />);

    const [added, removed] = [row("add"), row("del")].map((line) => Array.from(line?.querySelectorAll("span span") ?? []).filter((span) => span.className.includes("66")));
    expect(added.map((span) => span.textContent)).toEqual(["2"]);
    expect(removed.map((span) => span.textContent)).toEqual(["1"]);
  });

  it("colours the code with the highlight theme and keeps each line's text", async () => {
    render(<DiffCode lines={LINES} path="a.ts" />);
    expect(row("add")).toHaveTextContent("const a = 2;");

    await waitFor(() => expect(row("add")?.querySelectorAll("span[style]").length).toBeGreaterThan(2));

    expect(code().style.background).toBe("");
    expect(code().className).toContain("bg-bg");
    expect(row("add")?.textContent).toBe("1+const a = 2;");
    expect(row("del")?.textContent).toBe("1-const a = 1;");
    expect(row("add")?.querySelectorAll("span[style]").length).toBeGreaterThan(2);
  });

  it("tints only the added and removed lines, leaving headers and context on the colour of the window", () => {
    render(<DiffCode lines={LINES} path="a.ts" />);

    expect(row("hunk")).toHaveTextContent("@@ -1 +1 @@");
    expect(row("hunk")?.className).not.toContain("bg-");
    expect(row("add")?.className).toContain("bg-");
    expect(row("del")?.className).toContain("bg-");
  });

  it("changes colours with the highlight theme", async () => {
    render(<DiffCode lines={LINES} path="a.ts" />);
    const colours = () => Array.from(row("add")?.querySelectorAll<HTMLElement>("span[style]") ?? []).map((span) => span.style.color).join();
    await waitFor(() => expect(colours()).not.toBe(""));
    const before = colours();

    act(() => useAppStore.getState().setAppearance({ syntaxTheme: "dracula" }));

    await waitFor(() => expect(colours()).not.toBe(before));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  describe("choosing lines", () => {
    const TWO_HUNKS = parseDiff("@@ -1,2 +1,2 @@\n-a\n+b\n c\n@@ -9,1 +9,2 @@\n z\n+y\n");
    const picking = (skipped: number[] = [], onToggle = vi.fn()) => ({ skipped: new Set(skipped), onToggle });

    it("puts a checkbox on each changed line and on each hunk, ticked unless left out", () => {
      render(<DiffCode lines={TWO_HUNKS} path="a.ts" picking={picking([1])} />);

      expect(screen.getByRole("checkbox", { name: "Include removed line 1" })).toBeChecked();
      expect(screen.getByRole("checkbox", { name: "Include added line 1" })).not.toBeChecked();
      expect(screen.getAllByRole("checkbox", { name: /Include (added|removed) line/ })).toHaveLength(3);
      expect(screen.getAllByRole("checkbox", { name: /Include hunk/ })).toHaveLength(2);
      const first = screen.getByRole("checkbox", { name: "Include hunk @@ -1,2 +1,2 @@" });
      expect(first).toHaveProperty("indeterminate", true);
      expect(screen.getByRole("checkbox", { name: "Include hunk @@ -9,1 +9,2 @@" })).toBeChecked();
    });

    it("gives the numbers of a line, or of a whole hunk, when ticked", async () => {
      const onToggle = vi.fn();
      render(<DiffCode lines={TWO_HUNKS} path="a.ts" picking={picking([], onToggle)} />);

      await userEvent.click(screen.getAllByRole("checkbox", { name: /Include (added|removed) line/ })[1]);
      expect(onToggle).toHaveBeenLastCalledWith([1]);

      await userEvent.click(screen.getByRole("checkbox", { name: "Include hunk @@ -1,2 +1,2 @@" }));
      expect(onToggle).toHaveBeenLastCalledWith([0, 1]);
    });

    const BLOCKS = parseDiff("@@ -1,3 +1,5 @@\n-a\n+b\n+c\n d\n+e\n f\n");
    const handle = () => screen.getByRole("button", { name: "Include 3 lines from removed line 1" });

    it("takes a whole block of changed lines in or out at once, from any of its rows", async () => {
      const onToggle = vi.fn();
      const { container } = render(<DiffCode lines={BLOCKS} path="a.ts" picking={picking([], onToggle)} />);

      await userEvent.click(handle());
      expect(onToggle).toHaveBeenLastCalledWith([0, 1, 2]);

      const rows = container.querySelectorAll("[data-block]");
      expect(rows).toHaveLength(3);
      await userEvent.click(rows[2]);
      expect(onToggle).toHaveBeenLastCalledWith([0, 1, 2]);
      expect(onToggle).toHaveBeenCalledTimes(2);
    });

    it("shows a block as taken only while all of its lines are", () => {
      const { rerender } = render(<DiffCode lines={BLOCKS} path="a.ts" picking={picking()} />);
      expect(handle()).toHaveAttribute("aria-pressed", "true");

      rerender(<DiffCode lines={BLOCKS} path="a.ts" picking={picking([1])} />);
      expect(handle()).toHaveAttribute("aria-pressed", "mixed");

      rerender(<DiffCode lines={BLOCKS} path="a.ts" picking={picking([0, 1, 2])} />);
      expect(handle()).toHaveAttribute("aria-pressed", "false");
    });

    it("has no checkboxes when nothing is being chosen", () => {
      render(<DiffCode lines={TWO_HUNKS} path="a.ts" />);

      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    });
  });

  describe("commenting on a line", () => {
    const lineOf = (kind: string) => document.querySelector(`[data-line="${kind}"]`) as HTMLElement;
    /** A right click on the added or the removed line; answers whether the usual menu was left to open. */
    const ask = (kind: "add" | "del") => fireEvent.contextMenu(lineOf(kind));
    const box = () => screen.getByRole("textbox", { name: "Comment" });

    it("leaves the usual menu when nothing takes the comments", () => {
      render(<DiffCode lines={LINES} path="a.ts" />);

      expect(ask("add")).toBe(true);
      expect(screen.queryByRole("textbox", { name: "Comment" })).not.toBeInTheDocument();
    });

    it("shows nothing on a line until it is right clicked, and a hunk header takes no comment", () => {
      render(<DiffCode lines={LINES} path="a.ts" onComment={vi.fn()} />);
      expect(screen.queryByRole("button")).not.toBeInTheDocument();

      expect(fireEvent.contextMenu(lineOf("hunk"))).toBe(true);
      expect(screen.queryByRole("textbox", { name: "Comment" })).not.toBeInTheDocument();

      expect(ask("add")).toBe(false);
      expect(box()).toBeInTheDocument();
    });

    it("leaves the usual menu when text is selected, so that it can be copied", () => {
      render(<DiffCode lines={LINES} path="a.ts" onComment={vi.fn()} />);
      window.getSelection()?.selectAllChildren(lineOf("add"));

      expect(ask("add")).toBe(true);
      expect(screen.queryByRole("textbox", { name: "Comment" })).not.toBeInTheDocument();
      window.getSelection()?.removeAllRanges();
    });

    it("is a single line that Enter sends", async () => {
      const onComment = vi.fn(async () => null);
      render(<DiffCode lines={LINES} path="a.ts" onComment={onComment} />);
      ask("add");
      expect(box().tagName).toBe("INPUT");

      await userEvent.type(box(), "Why 2?{Enter}");

      expect(onComment).toHaveBeenCalledWith(LINES[2], "Why 2?");
      expect(screen.queryByRole("textbox", { name: "Comment" })).not.toBeInTheDocument();
    });

    it("opens a box under the line, and hands over the line and the text, then closes", async () => {
      const onComment = vi.fn(async () => null);
      render(<DiffCode lines={LINES} path="a.ts" onComment={onComment} />);

      ask("add");
      expect(screen.getByRole("button", { name: "Comment" })).toBeDisabled();
      await userEvent.type(box(), "Why 2?");
      await userEvent.click(screen.getByRole("button", { name: "Comment" }));

      expect(onComment).toHaveBeenCalledWith(LINES[2], "Why 2?");
      expect(screen.queryByRole("textbox", { name: "Comment" })).not.toBeInTheDocument();
    });

    it("keeps the box and the text, and says why, when the comment could not be sent", async () => {
      const onComment = vi.fn(async () => "There is no terminal running to send it to.");
      render(<DiffCode lines={LINES} path="a.ts" onComment={onComment} />);

      ask("add");
      await userEvent.type(box(), "Why 2?");
      await userEvent.click(screen.getByRole("button", { name: "Comment" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("no terminal");
      expect(box()).toHaveValue("Why 2?");
    });

    it("sends with Ctrl+Enter too, and closes with Cancel or Escape without sending", async () => {
      const onComment = vi.fn(async () => null);
      render(<DiffCode lines={LINES} path="a.ts" onComment={onComment} />);

      ask("add");
      await userEvent.type(box(), "one{Control>}{Enter}{/Control}");
      expect(onComment).toHaveBeenCalledWith(LINES[2], "one");

      ask("del");
      await userEvent.type(box(), "two");
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("textbox", { name: "Comment" })).not.toBeInTheDocument();

      ask("del");
      await userEvent.keyboard("{Escape}");
      expect(screen.queryByRole("textbox", { name: "Comment" })).not.toBeInTheDocument();
      expect(onComment).toHaveBeenCalledTimes(1);
    });

    it("keeps the box and what was typed when the diff is read again, even if its line moved", async () => {
      const onComment = vi.fn(async () => null);
      const { rerender } = render(<DiffCode lines={LINES} path="a.ts" onComment={onComment} />);
      ask("add");
      await userEvent.type(box(), "still here");

      const shifted = parseDiff("@@ -1 +1 @@\n context\n-const a = 1;\n+const a = 2;\n");
      rerender(<DiffCode lines={shifted} path="a.ts" onComment={onComment} />);

      expect(box()).toHaveValue("still here");
    });

    it("closes the box when the line it was about is gone", async () => {
      const { rerender } = render(<DiffCode lines={LINES} path="a.ts" onComment={vi.fn()} />);
      ask("add");

      rerender(<DiffCode lines={parseDiff("@@ -1 +1 @@\n-const a = 1;\n+const a = 3;\n")} path="a.ts" onComment={vi.fn()} />);

      expect(screen.queryByRole("textbox", { name: "Comment" })).not.toBeInTheDocument();
    });

    it("shows one box at a time", async () => {
      render(<DiffCode lines={LINES} path="a.ts" onComment={vi.fn()} />);

      ask("del");
      ask("add");

      expect(screen.getAllByRole("textbox", { name: "Comment" })).toHaveLength(1);
    });
  });
});
