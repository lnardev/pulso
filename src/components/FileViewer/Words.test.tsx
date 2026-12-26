import { currentCompletions, startCompletion } from "@codemirror/autocomplete";
import { EditorView } from "@codemirror/view";
import { act, fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CodeEditor } from "./CodeEditor";

vi.mock("../../lib/highlight", () => ({ colorFile: vi.fn(async () => null) }));

// jsdom measures no text, which CodeMirror asks for to place its list.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const pause = () => act(() => new Promise((done) => setTimeout(done, 200)));

/** Mounts the editor on `before`, then types `typed` at its end. */
async function mount(path: string, before: string, typed: string) {
  const { container } = render(<CodeEditor initial={before} path={path} onChange={vi.fn()} onSave={vi.fn()} onPoint={vi.fn()} />);
  const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor") as HTMLElement) as EditorView;
  await act(async () => {
    await import("./words");
    await import("./emmet");
  });
  const end = before.length;
  act(() => view.dispatch({ changes: { from: end, insert: typed }, selection: { anchor: end + typed.length }, userEvent: "input.type" }));
  act(() => {
    startCompletion(view);
  });
  await pause();
  const labels = currentCompletions(view.state).map((option) => option.label);
  const tab = () => act(() => void fireEvent.keyDown(view.contentDOM, { key: "Tab", code: "Tab", keyCode: 9 }));
  return { view, labels, tab, text: () => view.state.doc.toString() };
}

describe("words of the file", () => {
  it.each([["a.js"], ["a.go"], ["notes"]])("are suggested in %s and taken with Tab", async (path) => {
    const { labels, tab, text } = await mount(path, "const nombreCliente = 1;\n", "nom");

    expect(labels).toEqual(["nombreCliente"]);
    tab();

    expect(text()).toBe("const nombreCliente = 1;\nnombreCliente");
  });

  it("leave Enter to break the line, so a word typed in prose is not replaced", async () => {
    const { view, labels, text } = await mount("notes.md", "there\n", "the");

    expect(labels).toEqual(["there"]);
    act(() => void fireEvent.keyDown(view.contentDOM, { key: "Enter", code: "Enter", keyCode: 13 }));

    expect(text()).toBe("there\nthe\n");
  });

  it("leave Enter to take what Emmet offers", async () => {
    const { view, text } = await mount("a.html", "", "p");

    act(() => void fireEvent.keyDown(view.contentDOM, { key: "Enter", code: "Enter", keyCode: 13 }));

    expect(text()).toBe("<p></p>");
  });

  it("come after what Emmet offers", async () => {
    const { labels } = await mount("a.html", "<p>portada</p>\n", "p");

    expect(labels[0]).toBe("p");
    expect(labels).toContain("portada");
    expect(labels.indexOf("portada")).toBeGreaterThan(labels.indexOf("progress"));
  });

  it("are suggested in JSX, where Emmet only answers to Tab", async () => {
    const { labels } = await mount("a.tsx", "const divisor = 2;\n", "  div");

    expect(labels).toEqual(["divisor"]);
  });

  it("leave Tab to indent when there is nothing to suggest", async () => {
    const { labels, tab, text } = await mount("a.js", "", "zzz");

    expect(labels).toEqual([]);
    tab();

    expect(text()).toBe("  zzz");
  });
});
