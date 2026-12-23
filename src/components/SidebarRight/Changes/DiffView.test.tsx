import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangedFile } from "../../../lib/tauri";
import { useAppStore } from "../../../store/useAppStore";
import { useLineSelection } from "../../../store/useLineSelection";
import { DiffView } from "./DiffView";

const ipc = vi.hoisted(() => ({ gitDiff: vi.fn(), gitDiffHead: vi.fn(), ptyWrite: vi.fn(async () => {}) }));
vi.mock("../../../lib/tauri", () => ipc);
// Colouring is `DiffCode`'s subject; here each line stays in one piece.
vi.mock("../../../lib/highlight", () => ({ colorDiff: () => new Promise(() => {}) }));

const both: ChangedFile = { path: "a.ts", oldPath: null, kind: "modified", staged: { added: 1, removed: 0 }, unstaged: { added: 0, removed: 1 } };
const moved: ChangedFile = { ...both, kind: "renamed", oldPath: "b.ts" };
const show = (file: ChangedFile, filter: "all" | "staged" | "unstaged" = "all") =>
  render(<DiffView root="/code/api" file={file} filter={filter} />);

describe("DiffView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useLineSelection.setState(useLineSelection.getInitialState());
    ipc.gitDiffHead.mockResolvedValue("@@ -1 +1 @@\n-old\n+new\n");
    ipc.gitDiff.mockImplementation(async (_root: string, _path: string, staged: boolean) => (staged ? "@@ -1 +1 @@\n+added\n" : "@@ -1 +0 @@\n-removed\n"));
  });

  it("shows each side under its own title, marking added and removed lines", async () => {
    show(moved);

    expect((await screen.findByText("added")).closest("[data-line]")).toHaveAttribute("data-line", "add");
    expect(screen.getByText("removed").closest("[data-line]")).toHaveAttribute("data-line", "del");
    expect(screen.getByText("Staged")).toBeInTheDocument();
    expect(screen.getByText("Unstaged")).toBeInTheDocument();
  });

  it("shows a modified file whole, from the last commit, with a box on each changed line", async () => {
    show(both);

    expect((await screen.findByText("new")).closest("[data-line]")).toHaveAttribute("data-line", "add");
    expect(ipc.gitDiffHead).toHaveBeenCalledWith("/code/api", "a.ts");
    expect(ipc.gitDiff).not.toHaveBeenCalled();
    expect(screen.queryByText("Staged")).not.toBeInTheDocument();
    expect(await screen.findByRole("checkbox", { name: "Include added line 1" })).toBeChecked();
  });

  it("leaves a line out of the commit when its box is unticked, and puts it back", async () => {
    show(both);

    await userEvent.click(await screen.findByRole("checkbox", { name: "Include added line 1" }));

    const picked = useLineSelection.getState().picks["/code/api\0a.ts"];
    expect([...picked.skipped]).toEqual([1]);
    expect(screen.getByRole("checkbox", { name: "Include added line 1" })).not.toBeChecked();
    await userEvent.click(screen.getByRole("checkbox", { name: "Include added line 1" }));
    expect(useLineSelection.getState().picks["/code/api\0a.ts"].skipped.size).toBe(0);
  });

  it("offers no boxes when only one side is shown, or for a file that is not just modified", async () => {
    const { unmount } = show(both, "staged");
    await screen.findByText("added");
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    unmount();

    show(moved);
    await screen.findByText("added");
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(ipc.gitDiffHead).not.toHaveBeenCalled();
  });

  it("asks only for the side being filtered", async () => {
    show(both, "unstaged");

    expect(await screen.findByText("removed")).toBeInTheDocument();
    expect(ipc.gitDiff.mock.calls).toEqual([["/code/api", "a.ts", false]]);
  });

  it("says a file is binary instead of showing its header", async () => {
    ipc.gitDiff.mockResolvedValue("diff --git a/x b/x\nBinary files a/x and b/x differ\n");
    show(both, "staged");
    expect(await screen.findByText("Binary file")).toBeInTheDocument();
  });

  it("shows only the start of a very long diff", async () => {
    ipc.gitDiff.mockResolvedValue("@@ -0,0 +1 @@\n" + "+x\n".repeat(6000));
    show(both, "staged");
    expect(await screen.findByText("Showing the first 5000 lines")).toBeInTheDocument();
    expect(screen.getAllByText("x")).toHaveLength(4999);
  }, 15_000);

  it("says why the diff could not be read", async () => {
    ipc.gitDiff.mockRejectedValue("fatal: bad revision");
    show(both, "staged");
    expect(await screen.findByRole("alert")).toHaveTextContent("bad revision");
  });

  it("writes a comment on a line into the terminal, with the file and the line, without sending it", async () => {
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.getState().addTab();
    useAppStore.getState().setSession(useAppStore.getState().tabs[0].id, "s1");
    show(both, "unstaged");
    await screen.findByText("removed");

    fireEvent.contextMenu(document.querySelector('[data-line="del"]') as HTMLElement);
    await userEvent.type(screen.getByRole("textbox", { name: "Comment" }), "Needed?");
    await userEvent.click(screen.getByRole("button", { name: "Comment" }));

    expect(ipc.ptyWrite).toHaveBeenCalledWith("s1", "a.ts:1 (removed) `removed` Needed?");
  });

  it("names a file of another folder of the workspace by its whole path", async () => {
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.getState().addWorkspace("/code/main");
    useAppStore.getState().addTab();
    useAppStore.getState().setSession(useAppStore.getState().tabs[0].id, "s1");
    render(<DiffView root="/code/web" file={both} filter="unstaged" />);
    await screen.findByText("removed");

    fireEvent.contextMenu(document.querySelector('[data-line="del"]') as HTMLElement);
    await userEvent.type(screen.getByRole("textbox", { name: "Comment" }), "Needed?");
    await userEvent.click(screen.getByRole("button", { name: "Comment" }));

    expect(ipc.ptyWrite).toHaveBeenLastCalledWith("s1", "/code/web/a.ts:1 (removed) `removed` Needed?");
  });
});
