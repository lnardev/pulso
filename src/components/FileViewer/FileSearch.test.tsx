import { EditorView } from "@codemirror/view";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CodeEditor } from "./CodeEditor";

function mount(text = "uno dos\ntres dos\n") {
  const onChange = vi.fn();
  const { container } = render(<CodeEditor initial={text} path="a.txt" onChange={onChange} onSave={vi.fn()} onPoint={vi.fn()} />);
  const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor") as HTMLElement) as EditorView;
  const press = (target: Element, key: string, more: KeyboardEventInit = {}) => act(() => void fireEvent.keyDown(target, { key, ...more }));
  const open = () => press(view.contentDOM, "f", { code: "KeyF", keyCode: 70, ctrlKey: true });
  const find = (words: string) => {
    const field = screen.getByRole("textbox", { name: "Find" });
    fireEvent.change(field, { target: { value: words } });
    fireEvent.keyUp(field);
    return field;
  };
  const selected = () => [view.state.selection.main.from, view.state.selection.main.to];
  return { view, onChange, press, open, find, selected };
}

describe("searching in a file", () => {
  it("opens with the find shortcut, Cmd+F on a Mac and Ctrl+F here, and closes with Escape", () => {
    const { open, press } = mount();
    expect(screen.queryByRole("textbox", { name: "Find" })).toBeNull();

    open();
    press(screen.getByRole("textbox", { name: "Find" }), "Escape", { keyCode: 27 });

    expect(screen.queryByRole("textbox", { name: "Find" })).toBeNull();
  });

  it("goes from one match to the next with Enter", () => {
    const { open, find, press, selected } = mount();
    open();
    const field = find("dos");

    press(field, "Enter", { keyCode: 13 });
    expect(selected()).toEqual([4, 7]);
    press(field, "Enter", { keyCode: 13 });
    expect(selected()).toEqual([13, 16]);
  });

  it("replaces every match, and reports the new text", () => {
    const { open, find, onChange } = mount();
    open();
    find("dos");
    const replacement = screen.getByRole("textbox", { name: "Replace" });
    fireEvent.change(replacement, { target: { value: "2" } });
    fireEvent.keyUp(replacement);

    fireEvent.click(screen.getByRole("button", { name: "replace all" }));

    expect(onChange).toHaveBeenLastCalledWith("uno 2\ntres 2\n");
  });
});
