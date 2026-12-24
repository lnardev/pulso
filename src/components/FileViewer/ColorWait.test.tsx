import { EditorView } from "@codemirror/view";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileColoring } from "../../lib/highlight";
import { CodeEditor } from "./CodeEditor";
import { CodeView } from "./CodeView";

const highlight = vi.hoisted(() => ({ colorFile: vi.fn() }));
vi.mock("../../lib/highlight", () => highlight);

const coloring: FileColoring = { background: "#101010", foreground: "#eeeeee", lines: [[{ content: "one", color: "#ff0000" }]] };

/** Colours that arrive when the test says so. */
function slowColors(): () => Promise<void> {
  let arrive = (): void => {};
  highlight.colorFile.mockReset();
  highlight.colorFile.mockImplementation(() => new Promise<FileColoring>((resolve) => (arrive = () => resolve(coloring))));
  return async () => {
    await act(() => vi.waitFor(() => expect(highlight.colorFile).toHaveBeenCalled()));
    await act(async () => arrive());
  };
}

const nothing = (): void => {};
const viewers = [
  ["the editor", () => <CodeEditor initial="one" path="a.ts" onChange={nothing} onSave={nothing} onPoint={nothing} />, ".cm-editor"],
  ["the read-only view", () => <CodeView text="one" path="a.ts" onPoint={nothing} />, "pre"],
] as const;

describe.each(viewers)("waiting for the colours in %s", (_name, viewer, shown) => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const mount = () => {
    const { container } = render(viewer());
    return { held: () => container.querySelector(shown)?.closest(".opacity-0") !== null, container };
  };

  it("holds the text back until it is coloured", async () => {
    const arrive = slowColors();
    const { held, container } = mount();
    expect(held()).toBe(true);

    await arrive();

    expect(held()).toBe(false);
    expect(container.querySelector('[style*="color: rgb(255, 0, 0)"]')).toHaveTextContent("one");
  });

  it("shows it plain when the colours take too long", async () => {
    slowColors();
    const { held } = mount();

    await act(() => vi.advanceTimersByTimeAsync(199));
    expect(held()).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(1));

    expect(held()).toBe(false);
  });
});

describe("the editor once shown", () => {
  it("is not hidden again while it is coloured anew", async () => {
    const arrive = slowColors();
    const { container } = render(<CodeEditor initial="one" path="a.ts" onChange={nothing} onSave={nothing} onPoint={nothing} />);
    await arrive();
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor") as HTMLElement) as EditorView;

    act(() => view.dispatch({ changes: { from: 0, insert: "zero " } }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));

    expect(container.querySelector(".opacity-0")).toBeNull();
  });
});
