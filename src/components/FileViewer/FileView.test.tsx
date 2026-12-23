import { act, fireEvent, render, screen } from "@testing-library/react";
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

async function show(path: string, text: string, size = text.length): Promise<HTMLElement> {
  ipc.fsReadFile.mockResolvedValue({ text, size });
  useAppStore.getState().openFile(path);
  let container = document.body;
  await act(async () => {
    container = render(<Shown />).container;
  });
  return container;
}

const lines = (container: HTMLElement) => [...container.querySelectorAll("[data-line] code")].map((line) => line.textContent);
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

describe("FileView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.getState().addWorkspace("/code/api");
    highlight.colorFile.mockResolvedValue({ background: "#000000", foreground: "#ffffff", lines: null });
    ipc.openInIde.mockResolvedValue(undefined);
  });

  it("shows the file's lines, numbered, with their count", async () => {
    const container = await show("/code/api/a.ts", "one\r\n  two\n");

    expect(ipc.fsReadFile).toHaveBeenCalledWith("/code/api/a.ts");
    expect(lines(container)).toEqual(["one", "  two", ""]);
    expect([...container.querySelectorAll("[data-line] > span")].map((number) => number.textContent)).toEqual(["1", "2", "3"]);
    expect(screen.getByText("3 lines")).toBeInTheDocument();
  });

  it.each([
    [902, "902 B"],
    [18_125, "17.7 KB"],
    [1_048_576, "1.0 MB"],
  ])("writes a size of %d bytes as %s", async (size, written) => {
    await show("/code/api/a.ts", "x", size);
    expect(screen.getByText(written)).toBeInTheDocument();
  });

  it("carries a long line over to the next one instead of scrolling sideways", async () => {
    const container = await show("/code/api/a.ts", "a very long line");

    expect(container.querySelector("[data-line] code")).toHaveClass("whitespace-pre-wrap");
  });

  it("colours the code with the highlight theme", async () => {
    highlight.colorFile.mockResolvedValue({ background: "#000000", foreground: "#ffffff", lines: [[{ content: "one", color: "#ff0000" }]] });

    await show("/code/api/a.ts", "one");

    expect(await screen.findByText("one")).toHaveStyle({ color: "#ff0000" });
    expect(highlight.colorFile).toHaveBeenCalledWith("one", "/code/api/a.ts", "github", false);
  });

  it("tells the line and column where the pointer landed", async () => {
    const container = await show("/code/api/a.ts", "one\nsecond");
    expect(screen.getByText("Ln 1, Col 1")).toBeInTheDocument();
    const code = container.querySelectorAll("[data-line] code")[1];
    window.getSelection()?.collapse(code.firstChild, 2);

    fireEvent.mouseUp(code);

    expect(screen.getByText("Ln 2, Col 3")).toBeInTheDocument();
  });

  it("previews markdown and can show it as written", async () => {
    const container = await show("/code/api/notes.md", "# Title\n\n| A | B |\n|---|---|\n| 1 | 2 |");

    expect(await screen.findByRole("heading", { name: "Title" })).toBeInTheDocument();
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preview" })).toHaveAttribute("aria-pressed", "true");

    await press("Source");
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(lines(container)[0]).toBe("# Title");
    expect(useAppStore.getState().files[0].source).toBe(true);

    await press("Preview");
    expect(await screen.findByRole("heading", { name: "Title" })).toBeInTheDocument();
  });

  it("never navigates, loads or runs anything from a preview", async () => {
    const container = await show("/code/api/a.md", "[site](https://example.com) ![logo](https://example.com/x.png)\n\n<script>bad()</script>\n\ndone");

    expect(await screen.findByText("done")).toBeInTheDocument();
    expect(screen.getByTitle("https://example.com")).toHaveTextContent("site");
    expect(screen.getByText("[image: logo]")).toBeInTheDocument();
    expect(container.querySelector("a, img, script")).toBeNull();
  });

  it("offers no preview for what is not markdown", async () => {
    await show("/code/api/a.ts", "x");
    expect(screen.queryByRole("button", { name: "Preview" })).not.toBeInTheDocument();
  });

  it("says why a file cannot be shown and still offers the editor", async () => {
    ipc.fsReadFile.mockRejectedValue("this is a binary file");
    useAppStore.getState().openFile("/code/api/logo.bin");
    await act(async () => {
      render(<Shown />);
    });

    expect(screen.getByRole("alert")).toHaveTextContent("this is a binary file");
    await press("Open file in VS Code");
    expect(ipc.openInIde).toHaveBeenCalledWith("/code/api/logo.bin", "code");
  });

  it("says why the editor did not open", async () => {
    ipc.openInIde.mockRejectedValue("code is not installed or not on your PATH");
    await show("/code/api/a.ts", "x");

    await press("Open file in VS Code");

    expect(screen.getByRole("alert")).toHaveTextContent("code is not installed");
  });

  it("reads the file again when the window gets focus", async () => {
    const container = await show("/code/api/a.ts", "before");
    ipc.fsReadFile.mockResolvedValue({ text: "after", size: 5 });

    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });

    expect(lines(container)).toEqual(["after"]);
  });

  describe("an image", () => {
    const PIXEL = Uint8Array.from([137, 80, 78, 71]).buffer;

    async function showImage(path: string): Promise<void> {
      ipc.fsReadImage.mockResolvedValue(PIXEL);
      useAppStore.getState().openFile(path);
      await act(async () => {
        render(<Shown />);
      });
    }

    it.each([
      ["/code/api/logo.png", "image/png"],
      ["/code/api/Photo.JPG", "image/jpeg"],
      ["/code/api/icon.ico", "image/x-icon"],
      ["/code/api/vector.svg", "image/svg+xml"],
      ["/code/api/anim.gif", "image/gif"],
    ])("is shown as a picture, not read as text: %s", async (path, mime) => {
      await showImage(path);

      const image = await screen.findByRole("img", { name: path.split("/").pop() });
      expect(image.getAttribute("src")?.startsWith(`data:${mime};base64,`)).toBe(true);
      expect(ipc.fsReadImage).toHaveBeenCalledWith(path);
      expect(ipc.fsReadFile).not.toHaveBeenCalled();
    });

    it("says its size and, once drawn, its dimensions", async () => {
      await showImage("/code/api/logo.png");
      const image = await screen.findByRole("img", { name: "logo.png" });

      expect(screen.getByText("4 B")).toBeInTheDocument();
      Object.defineProperty(image, "naturalWidth", { value: 64 });
      Object.defineProperty(image, "naturalHeight", { value: 32 });
      fireEvent.load(image);

      expect(screen.getByText("64 × 32")).toBeInTheDocument();
    });

    it("says why it could not be read", async () => {
      ipc.fsReadImage.mockRejectedValue("this image is too large to show here");
      useAppStore.getState().openFile("/code/api/huge.png");
      await act(async () => {
        render(<Shown />);
      });

      expect(await screen.findByRole("alert")).toHaveTextContent("too large");
    });
  });
});
