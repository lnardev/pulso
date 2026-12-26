import { currentCompletions, startCompletion } from "@codemirror/autocomplete";
import { EditorView } from "@codemirror/view";
import { act, fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CodeEditor } from "./CodeEditor";

vi.mock("../../lib/highlight", () => ({ colorFile: vi.fn(async () => null) }));

/** Mounts the editor on a file and types at the end of its text, once Emmet has had time to load. */
async function mount(path: string, text: string) {
  const { container } = render(<CodeEditor initial="" path={path} onChange={vi.fn()} onSave={vi.fn()} onPoint={vi.fn()} />);
  const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor") as HTMLElement) as EditorView;
  await act(async () => {
    await import("./emmet");
  });
  act(() => view.dispatch({ changes: { from: 0, insert: text }, selection: { anchor: text.length }, userEvent: "input.type" }));
  const tab = (): boolean => !fireEvent.keyDown(view.contentDOM, { key: "Tab", code: "Tab", keyCode: 9 });
  return { view, tab, text: () => view.state.doc.toString() };
}

async function suggestions(view: EditorView): Promise<string[]> {
  act(() => {
    startCompletion(view);
  });
  await act(() => new Promise((done) => setTimeout(done, 200)));
  return currentCompletions(view.state)
    .filter((option) => option.detail === "Emmet")
    .map((option) => option.label);
}

describe("Emmet in the editor", () => {
  it("lists the tags that begin with what is typed in HTML, the exact one first", async () => {
    const { view } = await mount("a.html", "p");

    const labels = await suggestions(view);

    expect(labels[0]).toBe("p");
    expect(labels).toEqual(expect.arrayContaining(["param", "pic", "picture", "pre", "progress"]));
  });

  it("offers the page skeletons for html", async () => {
    const { view } = await mount("a.html", "ht");

    expect(await suggestions(view)).toEqual(expect.arrayContaining(["html", "html:5", "html:xml"]));
  });

  it("expands an abbreviation with Tab and leaves the caret in the first gap", async () => {
    const { view, tab, text } = await mount("a.html", "ul>li*2");

    act(() => {
      tab();
    });

    expect(text()).toBe("<ul>\n  <li></li>\n  <li></li>\n</ul>");
    expect(view.state.selection.main.head).toBe("<ul>\n  <li>".length);
  });

  it("keeps the braces written as text", async () => {
    const { tab, text } = await mount("a.html", "p{a {b}}");

    act(() => {
      tab();
    });

    expect(text()).toBe("<p>a {b}</p>");
  });

  it.each([["some words and a"], ['<div cl'], ["</p"], ["<script>\n  p"], ["<style>\n  p"]])("suggests nothing in %j", async (typed) => {
    const { view } = await mount("a.html", typed);

    expect(await suggestions(view)).toEqual([]);
  });

  it("turns a short CSS property into a declaration inside a rule", async () => {
    const { view, tab, text } = await mount("a.css", "a {\n  m10");

    expect(await suggestions(view)).toEqual(["m10"]);
    act(() => {
      tab();
    });

    expect(text()).toBe("a {\n  margin: 10px;");
  });

  it.each([["div"], ["a {\n  color: re"], ["a {\n  zzqx"]])("leaves CSS alone in %j", async (typed) => {
    const { view } = await mount("a.css", typed);

    expect(await suggestions(view)).toEqual([]);
  });

  it("expands JSX with Tab only, writing className", async () => {
    const { view, tab, text } = await mount("a.tsx", "  div.box");

    expect(await suggestions(view)).toEqual([]);
    act(() => {
      tab();
    });

    expect(text()).toBe('  <div className="box"></div>');
  });

  it.each([["const a = b"], ["  user.name"], ["  value"]])("indents, as before, after the code %j", async (typed) => {
    const { tab, text } = await mount("a.tsx", typed);

    act(() => {
      tab();
    });

    expect(text().trimStart()).toBe(typed.trimStart());
    expect(text()).not.toContain("<");
  });
});
