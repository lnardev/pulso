import { EditorView } from "@codemirror/view";
import { act, render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CodeEditor } from "./CodeEditor";

const painter = vi.hoisted(() => ({ takes: 0, colorFile: vi.fn() }));
vi.mock("../../lib/highlight", () => painter);

/** Paints the first word of each line red, after `painter.takes` milliseconds. */
painter.colorFile.mockImplementation(async (text: string) => {
  await new Promise((done) => setTimeout(done, painter.takes));
  return { background: "#000000", foreground: "#ffffff", lines: text.split("\n").map((line) => [{ content: line.split(" ")[0], color: "#ff0000" }]) };
});

const pause = (ms: number) => act(() => new Promise((done) => setTimeout(done, ms)));

describe("colouring while typing", () => {
  it("colours again on the next key after a round that failed", async () => {
    painter.takes = 0;
    const { container } = render(<CodeEditor initial="one" path="a.ts" onChange={vi.fn()} onSave={vi.fn()} onPoint={vi.fn()} />);
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor") as HTMLElement) as EditorView;
    const red = (): string => container.querySelector<HTMLElement>('.cm-line span[style*="color"]')?.textContent ?? "";
    const type = () => act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: "x" } }));
    await waitFor(() => expect(red()).toBe("one"));
    painter.colorFile.mockRejectedValueOnce(new Error("stopped"));

    type();
    await pause(200);
    type();

    await waitFor(() => expect(red()).toBe("onexx"));
  });

  it.each([[0], [180]])("colours what is typed without waiting for a pause, with a painter that takes %i ms", async (takes) => {
    painter.takes = takes;
    const { container } = render(<CodeEditor initial="one" path="a.ts" onChange={vi.fn()} onSave={vi.fn()} onPoint={vi.fn()} />);
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor") as HTMLElement) as EditorView;
    const red = (): string => container.querySelector<HTMLElement>('.cm-line span[style*="color"]')?.textContent ?? "";
    await waitFor(() => expect(red()).toBe("one"));

    // A key every 40 ms: never a pause as long as the old wait.
    for (let key = 0; key < 15; key += 1) {
      act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: "x" } }));
      await pause(40);
    }

    expect(red().length).toBeGreaterThan("onexxxxx".length);
    await waitFor(() => expect(red()).toBe(`one${"x".repeat(15)}`));
  });
});
