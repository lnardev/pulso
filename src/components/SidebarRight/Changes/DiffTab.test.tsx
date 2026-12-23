import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GitStatus } from "../../../lib/tauri";
import { useGitStore } from "../../../store/useGitStore";
import { DiffTab } from "./DiffTab";

const ipc = vi.hoisted(() => ({ gitDiffHead: vi.fn(async () => "@@ -0,0 +1 @@\n+new\n") }));
vi.mock("../../../lib/tauri", () => ipc);
// Colouring is `DiffCode`'s subject; here each line stays in one piece.
vi.mock("../../../lib/highlight", () => ({ colorDiff: () => new Promise(() => {}) }));

const changed: GitStatus = {
  branch: "main",
  upstream: null,
  ahead: 0,
  behind: 0,
  prefix: "",
  files: [{ path: "a.ts", oldPath: null, kind: "modified", staged: null, unstaged: { added: 1, removed: 0 } }],
};

describe("DiffTab", () => {
  beforeEach(() => {
    useGitStore.setState(useGitStore.getInitialState());
    useGitStore.setState({ cwd: "/code/api", status: changed });
  });

  it("shows the diff of the file, under its name", async () => {
    render(<DiffTab root="/code/api" path="a.ts" filter="all" />);

    expect(await screen.findByText("new")).toBeInTheDocument();
    expect(screen.getByText("a.ts")).toBeInTheDocument();
  });

  it("says when the file no longer has changes", () => {
    render(<DiffTab root="/code/api" path="a.ts" filter="all" />);

    act(() => useGitStore.setState({ status: { ...changed, files: [] } }));

    expect(screen.getByText("a.ts has no changes")).toBeInTheDocument();
  });

  it("waits for the repository of its own folder", () => {
    useGitStore.setState({ cwd: "/code/web" });
    render(<DiffTab root="/code/api" path="a.ts" filter="all" />);

    expect(screen.getByText("Loading changes…")).toBeInTheDocument();
  });
});
