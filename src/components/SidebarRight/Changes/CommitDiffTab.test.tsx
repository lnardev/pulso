import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../../store/useAppStore";
import { CommitDiffTab } from "./CommitDiffTab";

const ipc = vi.hoisted(() => ({ gitCommitFiles: vi.fn(), gitCommitDiff: vi.fn(), ptyWrite: vi.fn(async () => {}) }));
vi.mock("../../../lib/tauri", () => ipc);
// Colouring is `DiffCode`'s subject; here each line stays in one piece.
vi.mock("../../../lib/highlight", () => ({ colorDiff: () => new Promise(() => {}) }));

const HASH = "a".repeat(40);

describe("CommitDiffTab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ipc.gitCommitFiles.mockResolvedValue([{ path: "src/a.ts", oldPath: null, kind: "modified", stat: { added: 1, removed: 0 } }]);
    ipc.gitCommitDiff.mockResolvedValue("@@ -0,0 +1 @@\n+fresh\n");
  });

  it("shows the diff of the file in the commit, under its name and the short hash", async () => {
    render(<CommitDiffTab root="/code/api" hash={HASH} path="src/a.ts" />);

    expect(await screen.findByText("fresh")).toBeInTheDocument();
    expect(screen.getByText(/src\/a\.ts/)).toHaveTextContent("aaaaaaa");
    expect(ipc.gitCommitDiff).toHaveBeenCalledWith("/code/api", HASH, "src/a.ts", null);
  });

  it("diffs a renamed file against its old path", async () => {
    ipc.gitCommitFiles.mockResolvedValue([{ path: "src/a.ts", oldPath: "src/b.ts", kind: "renamed", stat: { added: 0, removed: 0 } }]);
    render(<CommitDiffTab root="/code/api" hash={HASH} path="src/a.ts" />);

    await screen.findByText("fresh");

    expect(ipc.gitCommitDiff).toHaveBeenCalledWith("/code/api", HASH, "src/a.ts", "src/b.ts");
  });

  it("says why the diff cannot be shown", async () => {
    ipc.gitCommitFiles.mockRejectedValue("bad object");
    render(<CommitDiffTab root="/code/api" hash={HASH} path="src/a.ts" />);

    expect(await screen.findByRole("alert")).toHaveTextContent("bad object");
  });

  it("says there is no terminal to write a comment to, and keeps the text", async () => {
    useAppStore.setState(useAppStore.getInitialState());
    render(<CommitDiffTab root="/code/api" hash={HASH} path="src/a.ts" />);
    await screen.findByText("fresh");

    fireEvent.contextMenu(document.querySelector('[data-line="add"]') as HTMLElement);
    await userEvent.type(screen.getByRole("textbox", { name: "Comment" }), "Why?");
    await userEvent.click(screen.getByRole("button", { name: "Comment" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("no terminal");
    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("Why?");
    expect(ipc.ptyWrite).not.toHaveBeenCalled();
  });
});
