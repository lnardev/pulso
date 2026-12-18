import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { FileTree } from "./FileTree";

const ipc = vi.hoisted(() => ({
  fsReadDir: vi.fn(),
  openInIde: vi.fn(async () => {}),
}));
vi.mock("../../lib/tauri", () => ipc);

const folder = (path: string) => ({ name: path.split("/").at(-1), path, isDir: true });
const file = (path: string) => ({ name: path.split("/").at(-1), path, isDir: false });

const disk: Record<string, unknown[]> = {
  "/code/api": [folder("/code/api/src"), folder("/code/api/empty"), folder("/code/api/locked"), file("/code/api/mi año.md")],
  "/code/api/src": [file("/code/api/src/main.rs")],
  "/code/api/empty": [],
};

const button = (name: string) => screen.findByRole("button", { name });

describe("FileTree", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    ipc.fsReadDir.mockImplementation(async (path: string) => {
      const entries = disk[path];
      if (!entries) throw `cannot read ${path}: Permission denied`;
      return entries;
    });
  });

  it("reads a folder only once it is opened", async () => {
    render(<FileTree root="/code/api" />);
    const src = await button("src");
    expect(src).toHaveAttribute("aria-expanded", "false");
    expect(ipc.fsReadDir).toHaveBeenCalledTimes(1);

    await userEvent.click(src);

    expect(await button("main.rs")).toBeInTheDocument();
    expect(ipc.fsReadDir).toHaveBeenLastCalledWith("/code/api/src");
  });

  it("reloads the open folders on refresh and closes them all on collapse", async () => {
    render(<FileTree root="/code/api" />);
    await userEvent.click(await button("src"));
    await button("main.rs");
    ipc.fsReadDir.mockClear();

    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await button("main.rs")).toBeInTheDocument();
    expect(ipc.fsReadDir.mock.calls.map(([path]) => path).sort()).toEqual(["/code/api", "/code/api/src"]);

    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(screen.queryByRole("button", { name: "main.rs" })).not.toBeInTheDocument();
  });

  it("says a folder is empty, and shows a read error without losing the rest", async () => {
    render(<FileTree root="/code/api" />);

    await userEvent.click(await button("empty"));
    expect(await screen.findByText("Empty folder")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "locked" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Permission denied");
    expect(screen.getByRole("button", { name: "mi año.md" })).toBeInTheDocument();
  });

  it("opens a file in the preferred editor", async () => {
    useAppStore.setState({ ide: "zed" });
    render(<FileTree root="/code/api" />);

    await userEvent.click(await button("mi año.md"));

    expect(ipc.openInIde).toHaveBeenCalledWith("/code/api/mi año.md", "zed");
  });

  it("says why a file did not open", async () => {
    ipc.openInIde.mockRejectedValueOnce("code is not installed or not on your PATH");
    render(<FileTree root="/code/api" />);

    await userEvent.click(await button("mi año.md"));

    expect(await screen.findByRole("alert")).toHaveTextContent("code is not installed");
  });
});
