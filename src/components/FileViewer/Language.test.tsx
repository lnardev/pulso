import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { FileView } from "./FileView";

const ipc = vi.hoisted(() => ({ fsReadFile: vi.fn(), fsReadImage: vi.fn(), openInIde: vi.fn() }));
vi.mock("../../lib/tauri", () => ipc);
const highlight = vi.hoisted(() => ({ colorFile: vi.fn() }));
vi.mock("../../lib/highlight", () => highlight);

function Shown() {
  const file = useAppStore((state) => state.files.find((entry) => entry.path === state.shownFile));
  return file ? <FileView file={file} /> : null;
}

async function show(path: string, text: string): Promise<void> {
  ipc.fsReadFile.mockResolvedValue({ text, size: text.length, editable: true, modified: 1 });
  useAppStore.getState().openFile(path);
  await act(async () => {
    render(<Shown />);
  });
}

// jsdom measures no text, which CodeMirror asks for to place its list.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const colouredAs = () => highlight.colorFile.mock.lastCall?.[1] as string;
const picker = () => screen.getByRole("button", { name: "Language" });

async function choose(name: string): Promise<void> {
  await userEvent.click(picker());
  await userEvent.click(screen.getByRole("menuitem", { name }));
}

describe("the language of an open file", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.getState().addWorkspace("/code/api");
    highlight.colorFile.mockResolvedValue({ background: "#000000", foreground: "#ffffff", lines: null });
  });

  it("is shown in the bar, with the line ending of the file", async () => {
    await show("/code/api/a.ts", "a\r\nb");

    expect(picker()).toHaveTextContent("TypeScript");
    expect(screen.getByText("CRLF")).toBeInTheDocument();
  });

  it("can be chosen, which recolours the file, and left to Auto Detect again", async () => {
    await show("/code/api/a.ts", "a");

    await choose("Python");

    expect(picker()).toHaveTextContent("Python");
    await waitFor(() => expect(colouredAs()).toBe("file.py"));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await choose("Auto Detect");

    expect(picker()).toHaveTextContent("TypeScript");
    await waitFor(() => expect(colouredAs()).toBe("/code/api/a.ts"));
  });

  it("turns Emmet on and off with it", async () => {
    await show("/code/api/a.txt", "");
    const tooltip = () => document.querySelector(".cm-tooltip-autocomplete");

    await choose("HTML");
    await act(async () => {
      await import("./emmet");
    });
    await userEvent.type(document.querySelector<HTMLElement>(".cm-content") as HTMLElement, "p");

    await waitFor(() => expect(tooltip()).toBeInTheDocument());

    await choose("Plain Text");

    await waitFor(() => expect(tooltip()).not.toBeInTheDocument());
  });
});
