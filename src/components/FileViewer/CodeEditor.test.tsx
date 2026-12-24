import { EditorView } from "@codemirror/view";
import { act, fireEvent, render, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CodeEditor } from "./CodeEditor";

const highlight = vi.hoisted(() => ({ colorFile: vi.fn() }));
vi.mock("../../lib/highlight", () => highlight);

/** Paints the first word of each line red and the rest white, as a theme would. */
highlight.colorFile.mockImplementation(async (text: string) => ({
  background: "#101010",
  foreground: "#eeeeee",
  lines: text.replaceAll("\r", "").split("\n").map((line) => {
    const [first, ...rest] = line.split(" ");
    return [{ content: first, color: "#ff0000" }, ...(rest.length > 0 ? [{ content: ` ${rest.join(" ")}`, color: "#ffffff" }] : [])];
  }),
}));

function mount(text = "one\ntwo\n") {
  const onChange = vi.fn();
  const onSave = vi.fn();
  const onPoint = vi.fn();
  const { container } = render(<CodeEditor initial={text} path="a.ts" onChange={onChange} onSave={onSave} onPoint={onPoint} />);
  const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor") as HTMLElement) as EditorView;
  return { view, onChange, onSave, onPoint, container, content: container.querySelector(".cm-content") as HTMLElement };
}

describe("CodeEditor", () => {
  it("shows the text it is given", () => {
    const { view } = mount();
    expect(view.state.doc.toString()).toBe("one\ntwo\n");
  });

  it("carries a long line over to the next one, so none is hidden to the side", () => {
    const { content } = mount();
    expect(content).toHaveClass("cm-lineWrapping");
  });

  it("reports the whole text after each change", () => {
    const { view, onChange } = mount();

    act(() => view.dispatch({ changes: { from: 0, insert: "zero " } }));

    expect(onChange).toHaveBeenLastCalledWith("zero one\ntwo\n");
  });

  it.each([["\r\n"], ["\r"], ["\n"]])("writes the line ending the file had, %j, and leaves the lines it did not touch as they were", (ending) => {
    const original = ["one", "two", ""].join(ending);
    const { view, onChange } = mount(original);

    act(() => view.dispatch({ changes: { from: 0, insert: "zero " } }));
    expect(onChange).toHaveBeenLastCalledWith(`zero ${original}`);

    act(() => view.dispatch({ changes: { from: 0, to: 5 } }));
    expect(onChange).toHaveBeenLastCalledWith(original);
  });

  it("saves with the save shortcut of the system, which is Ctrl+S here and Cmd+S on a Mac", () => {
    const { content, onSave, onChange } = mount();

    fireEvent.keyDown(content, { key: "s", ctrlKey: true });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("tells where the caret is, by line and column", () => {
    const { view, onPoint } = mount();

    act(() => view.dispatch({ selection: { anchor: 5 } }));

    expect(onPoint).toHaveBeenLastCalledWith({ line: 2, column: 2 });
  });

  it("colours the text with the highlight theme, and keeps the colours of what it did not touch while typing", async () => {
    const { view, container } = mount("let a\nlet b\n");
    const reds = () => [...container.querySelectorAll<HTMLElement>(".cm-content span")].filter((span) => span.style.color === "rgb(255, 0, 0)").map((span) => span.textContent);

    await waitFor(() => expect(reds()).toEqual(["let", "let"]));

    act(() => view.dispatch({ changes: { from: 0, insert: "const " } }));
    // Until it is coloured again, what was already coloured stays so.
    expect(reds().length).toBeGreaterThan(0);
    await waitFor(() => expect(reds()).toEqual(["const", "let"]));
  });

  it("keeps the background and the plain text of the interface, and the colours of the words from the theme", async () => {
    const { container } = mount("let a\n");
    const host = container.firstChild as HTMLElement;

    await waitFor(() => expect(container.querySelector<HTMLElement>('.cm-content span[style*="color"]')).not.toBeNull());

    expect(host.style.background).toBe("");
    expect(host.style.color).toBe("");
    expect(host).toHaveClass("bg-bg", "text-fg");
  });

  it("can be typed in and selected although the window turns the selection of text off", () => {
    mount();

    const styles = [...document.querySelectorAll("style")].map((style) => style.textContent).join("\n");
    expect(styles).toMatch(/\.cm-content[^{]*\{[^}]*user-select: text/);
    expect(styles).toMatch(/\.cm-content[^{]*\{[^}]*-webkit-user-select: text/);
  });

  it("ignores a selection of the whole text that nobody made, as the browser may leave on focus, and takes it from the user", () => {
    const { view, content } = mount("one\ntwo\n");

    act(() => view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } }));
    expect(view.state.selection.main.empty).toBe(true);

    fireEvent.keyDown(content, { key: "a", ctrlKey: true });
    expect(view.state.selection.main.from).toBe(0);
    expect(view.state.selection.main.to).toBe(view.state.doc.length);
  });

  it("does not paint a band on the line of the cursor", () => {
    const { container } = mount();

    expect(container.querySelector(".cm-activeLine")).toBeNull();
  });

  const conflicted = ["a", "<<<<<<< HEAD", "ours", "=======", "theirs", ">>>>>>> other", "b"];

  it.each([
    ["Accept current", ["a", "ours", "b"]],
    ["Accept incoming", ["a", "theirs", "b"]],
    ["Accept both", ["a", "ours", "theirs", "b"]],
  ])("solves a conflict with %s, keeping the line ending of the file", (name, expected) => {
    const { onChange, container } = mount(conflicted.join("\r\n"));

    fireEvent.click(within(container).getByRole("button", { name }));

    expect(onChange).toHaveBeenLastCalledWith(expected.join("\r\n"));
    expect(within(container).queryByRole("button", { name })).not.toBeInTheDocument();
  });

  it("leaves nothing of a conflict at the end of the file whose chosen side is empty", () => {
    const { onChange, container } = mount("a\n<<<<<<< HEAD\n=======\ntheirs\n>>>>>>> other\n");

    fireEvent.click(within(container).getByRole("button", { name: "Accept current" }));

    expect(onChange).toHaveBeenLastCalledWith("a\n");
  });

  it("tells the two sides of a conflict apart, and offers nothing in a file without one", () => {
    const { container } = mount(conflicted.join("\n"));
    const side = (name: string): (string | null)[] => [...container.querySelectorAll(`.cm-conflict-${name}`)].map((line) => line.textContent);
    expect(side("current")).toEqual(["<<<<<<< HEAD", "ours"]);
    expect(side("incoming")).toEqual(["theirs", ">>>>>>> other"]);

    expect(within(mount().container).queryByRole("button")).not.toBeInTheDocument();
  });
});
