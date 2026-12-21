import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangedFile } from "../../../lib/tauri";
import { DiffView } from "./DiffView";

const ipc = vi.hoisted(() => ({ gitDiff: vi.fn() }));
vi.mock("../../../lib/tauri", () => ipc);
// Colouring is `DiffCode`'s subject; here each line stays in one piece.
vi.mock("../../../lib/highlight", () => ({ colorDiff: () => new Promise(() => {}) }));

const both: ChangedFile = { path: "a.ts", oldPath: null, kind: "modified", staged: { added: 1, removed: 0 }, unstaged: { added: 0, removed: 1 } };
const show = (file: ChangedFile, filter: "all" | "staged" | "unstaged" = "all") =>
  render(<DiffView root="/code/api" file={file} filter={filter} />);

describe("DiffView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ipc.gitDiff.mockImplementation(async (_root: string, _path: string, staged: boolean) => (staged ? "@@ -1 +1 @@\n+added\n" : "@@ -1 +0 @@\n-removed\n"));
  });

  it("shows each side under its own title, marking added and removed lines", async () => {
    show(both);

    expect((await screen.findByText("added")).closest("[data-line]")).toHaveAttribute("data-line", "add");
    expect(screen.getByText("removed").closest("[data-line]")).toHaveAttribute("data-line", "del");
    expect(screen.getByText("Staged")).toBeInTheDocument();
    expect(screen.getByText("Unstaged")).toBeInTheDocument();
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
  });

  it("says why the diff could not be read", async () => {
    ipc.gitDiff.mockRejectedValue("fatal: bad revision");
    show(both, "staged");
    expect(await screen.findByRole("alert")).toHaveTextContent("bad revision");
  });
});
