import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { FileView } from "./FileView";

const ipc = vi.hoisted(() => ({ fsReadFile: vi.fn(), fsReadImage: vi.fn(), fsWriteFile: vi.fn(), openInIde: vi.fn() }));
vi.mock("../../lib/tauri", () => ipc);
vi.mock("../../lib/highlight", () => ({ colorFile: async () => ({ background: "#000000", foreground: "#ffffff", lines: null }) }));
// The real editor needs a layout engine; what matters here is what the view does with the text.
vi.mock("./CodeEditor", () => ({
  CodeEditor: ({ initial, onChange, onSave }: { initial: string; onChange: (text: string) => void; onSave: () => void }) => (
    <textarea aria-label="Editor" defaultValue={initial} onChange={(event) => onChange(event.target.value)} onKeyDown={(event) => event.key === "s" && event.ctrlKey && onSave()} />
  ),
}));

const path = "/code/api/a.ts";
const onDisk = (text: string, modified: number, editable = true) => ({ text, size: text.length, modified, editable });
const editor = () => screen.getByRole("textbox", { name: "Editor" }) as HTMLTextAreaElement;
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const type = (text: string) => fireEvent.change(editor(), { target: { value: text } });

function Shown() {
  const file = useAppStore((state) => state.files.find((entry) => entry.path === state.shownFile));
  return file ? <FileView file={file} /> : null;
}

async function show(file = path, disk = onDisk("one", 10)): Promise<ReturnType<typeof render>> {
  ipc.fsReadFile.mockResolvedValue(disk);
  useAppStore.getState().openFile(file);
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(<Shown />);
  });
  return view;
}

/** A disk where a write changes what the next read answers. */
const writes = (...modified: number[]): void => {
  const next = [...modified];
  ipc.fsWriteFile.mockImplementation(async (_path: string, text: string) => {
    const stamp = next.shift() as number;
    ipc.fsReadFile.mockResolvedValue(onDisk(text, stamp));
    return stamp;
  });
};

describe("editing a file", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.getState().addWorkspace("/code/api");
    ipc.openInIde.mockResolvedValue(undefined);
  });

  it("offers to edit text that can be saved as it is, and not a file that is not UTF-8", async () => {
    await show(path, onDisk("a\u{fffd}o", 10, false));
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("opens the editor over the text on disk, and leaves it only when nothing is unsaved", async () => {
    await show();
    await press("Edit");
    expect(editor().value).toBe("one");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    type("one!");
    expect(useAppStore.getState().drafts[path]).toEqual({ text: "one!", saved: "one", modified: 10 });
    expect(screen.getByRole("button", { name: "Done" })).toBeDisabled();

    type("one");
    expect(useAppStore.getState().drafts).toEqual({});
    await press("Done");
    expect(screen.queryByRole("textbox", { name: "Editor" })).not.toBeInTheDocument();
  });

  it("saves what was typed over the version it was read from, then lets the editor close", async () => {
    writes(20, 21);
    await show();
    await press("Edit");
    type("two");

    await press("Save");

    expect(ipc.fsWriteFile).toHaveBeenCalledWith(path, "two", 10);
    expect(useAppStore.getState().drafts).toEqual({});
    expect(screen.getByRole("button", { name: "Done" })).toBeEnabled();
    // Saved again from the new version, not from the one it was first read at.
    type("three");
    await press("Save");
    expect(ipc.fsWriteFile).toHaveBeenLastCalledWith(path, "three", 20);
  });

  it("saves with the shortcut of the editor", async () => {
    writes(20);
    await show();
    await press("Edit");
    type("two");

    await act(async () => {
      fireEvent.keyDown(editor(), { key: "s", ctrlKey: true });
    });

    expect(ipc.fsWriteFile).toHaveBeenCalledWith(path, "two", 10);
  });

  it("says why it could not save, and keeps what was typed", async () => {
    ipc.fsWriteFile.mockRejectedValue("cannot write /code/api/a.ts: Permission denied");
    await show();
    await press("Edit");
    type("two");

    await press("Save");

    expect(await screen.findByRole("alert")).toHaveTextContent("Permission denied");
    expect(useAppStore.getState().drafts[path].text).toBe("two");
  });

  it("does not overwrite a file that changed on disk: it offers to write over it or to read it again", async () => {
    ipc.fsWriteFile.mockRejectedValueOnce("this file changed on disk since it was opened");
    await show();
    await press("Edit");
    type("mine");
    await press("Save");
    expect(await screen.findByRole("alert")).toHaveTextContent("changed on disk");

    ipc.fsReadFile.mockResolvedValue(onDisk("theirs", 30));
    writes(40);
    await press("Overwrite");

    expect(ipc.fsWriteFile).toHaveBeenLastCalledWith(path, "mine", 30);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(useAppStore.getState().drafts).toEqual({});
  });

  it("reads the file again on Reload, dropping what was typed", async () => {
    ipc.fsWriteFile.mockRejectedValueOnce("this file changed on disk since it was opened");
    await show();
    await press("Edit");
    type("mine");
    await press("Save");
    await screen.findByRole("alert");

    ipc.fsReadFile.mockResolvedValue(onDisk("theirs", 30));
    await press("Reload");

    expect(editor().value).toBe("theirs");
    expect(useAppStore.getState().drafts).toEqual({});
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("follows a change on disk while nothing was typed, and warns when something was", async () => {
    await show();
    await press("Edit");
    ipc.fsReadFile.mockResolvedValue(onDisk("changed outside", 50));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(editor().value).toBe("changed outside");

    type("typed");
    ipc.fsReadFile.mockResolvedValue(onDisk("changed again", 60));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("changed on disk");
    expect(editor().value).toBe("typed");
  });

  it("brings back what was typed when the tab comes forward again", async () => {
    const first = await show();
    await press("Edit");
    type("kept");
    first.unmount();

    await show();

    expect(editor().value).toBe("kept");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("edits a markdown file as source", async () => {
    await show("/code/api/notes.md", onDisk("# Title", 10));
    await press("Edit");

    expect(editor().value).toBe("# Title");
    expect(useAppStore.getState().files[0].source).toBe(true);
  });

  it("goes back to the rendered page of a markdown file when editing is done", async () => {
    await show("/code/api/notes.md", onDisk("# Title", 10));
    await press("Edit");

    await press("Done");

    expect(useAppStore.getState().files[0].source).toBe(false);
  });

  it("keeps the source view of a markdown file that was already shown as source", async () => {
    useAppStore.getState().openFile("/code/api/notes.md");
    useAppStore.getState().setFileSource("/code/api/notes.md", true);
    await show("/code/api/notes.md", onDisk("# Title", 10));
    await press("Edit");

    await press("Done");

    expect(useAppStore.getState().files[0].source).toBe(true);
  });

  it("will not write over a file that stopped being UTF-8 text while the conflict was open", async () => {
    ipc.fsWriteFile.mockRejectedValueOnce("this file changed on disk since it was opened");
    await show();
    await press("Edit");
    type("mine");
    await press("Save");
    await screen.findByRole("alert");

    ipc.fsReadFile.mockResolvedValue(onDisk("a\u{fffd}o", 30, false));
    await press("Overwrite");

    expect(ipc.fsWriteFile).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("alert")).toHaveTextContent("no longer UTF-8");
  });

  it("takes an error that only mentions the words as a failure, not as a conflict", async () => {
    ipc.fsWriteFile.mockRejectedValue("cannot write /code/api/changed on disk.txt: Permission denied");
    await show();
    await press("Edit");
    type("two");

    await press("Save");

    expect(await screen.findByRole("alert")).toHaveTextContent("Permission denied");
    expect(screen.queryByRole("button", { name: "Overwrite" })).not.toBeInTheDocument();
  });
});
