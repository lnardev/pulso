import { EditorView } from "@codemirror/view";
import { act, fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CodeEditor } from "./CodeEditor";

function mount(text = "one\ntwo\n") {
  const onChange = vi.fn();
  const onSave = vi.fn();
  const onPoint = vi.fn();
  const { container } = render(<CodeEditor initial={text} onChange={onChange} onSave={onSave} onPoint={onPoint} />);
  const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor") as HTMLElement) as EditorView;
  return { view, onChange, onSave, onPoint, content: container.querySelector(".cm-content") as HTMLElement };
}

describe("CodeEditor", () => {
  it("shows the text it is given", () => {
    const { view } = mount();
    expect(view.state.doc.toString()).toBe("one\ntwo\n");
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
});
