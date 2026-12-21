import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangedFile, GitStatus } from "../../../lib/tauri";
import { useGitStore } from "../../../store/useGitStore";
import { ChangesView } from "./ChangesView";

const ipc = vi.hoisted(() => ({
  gitStatus: vi.fn(),
  gitDiff: vi.fn(async () => "@@ -1 +1 @@\n-old\n+new\n"),
  gitBranches: vi.fn(async () => ({ current: "feature/x", local: ["feature/x", "main"], remote: [] })),
  gitCheckoutBranch: vi.fn(async () => {}),
}));
vi.mock("../../../lib/tauri", () => ipc);

const files: ChangedFile[] = [
  { path: "src/main.rs", oldPath: null, kind: "modified", staged: { added: 3, removed: 1 }, unstaged: { added: 2, removed: 0 } },
  { path: "docs/after.md", oldPath: "docs/before.md", kind: "renamed", staged: { added: 0, removed: 0 }, unstaged: null },
  { path: "logo.png", oldPath: null, kind: "untracked", staged: null, unstaged: { added: null, removed: null } },
];
const status = (changes: ChangedFile[]): GitStatus => ({ branch: "feature/x", upstream: "origin/feature/x", ahead: 2, behind: 1, files: changes });

const onOpen = vi.fn();
const row = (name: RegExp) => screen.findByRole("button", { name });
const summary = () => screen.getByRole("group", { name: "Summary" });

describe("ChangesView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useGitStore.setState(useGitStore.getInitialState());
    ipc.gitStatus.mockResolvedValue(status(files));
  });

  it("shows the branch, the totals and the changed files by folder", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} />);

    expect(await row(/main\.rs.*\+5.*-1/)).toBeInTheDocument();
    expect(screen.getByText("feature/x")).toBeInTheDocument();
    expect(screen.getByText("↑2 ↓1")).toBeInTheDocument();
    expect(summary()).toHaveTextContent("+5 -1");
    expect(screen.getByRole("button", { name: /^src.*\+5.*-1/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /docs\/before\.md → after\.md/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /logo\.png/ })).not.toHaveTextContent("+");
    expect(ipc.gitStatus).toHaveBeenCalledWith("/code/api");
  });

  it("draws a guide line down each open folder of the changes", async () => {
    const { container } = render(<ChangesView root="/code/api" onOpen={onOpen} />);
    await row(/main\.rs/);
    // `src` and `docs` are open.
    expect(container.querySelectorAll("[data-guide]")).toHaveLength(2);

    await userEvent.click(screen.getByRole("button", { name: /^src/ }));
    expect(container.querySelectorAll("[data-guide]")).toHaveLength(1);
  });

  it("filters the files and totals, and closes a folder", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} />);
    await row(/main\.rs/);

    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Filter changes" }), "staged");
    expect(summary()).toHaveTextContent("+3 -1");
    expect(screen.queryByRole("button", { name: /logo\.png/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /^src/ }));
    expect(screen.queryByRole("button", { name: /main\.rs/ })).not.toBeInTheDocument();
  });

  it("asks for the diff of the chosen file with the filter in use", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} />);
    await row(/main\.rs/);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Filter changes" }), "staged");

    await userEvent.click(screen.getByRole("button", { name: /main\.rs/ }));

    expect(onOpen).toHaveBeenCalledWith("src/main.rs", "staged");
    expect(ipc.gitDiff).not.toHaveBeenCalled();
  });

  it("reads the repository again after switching branches", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} />);
    await row(/main\.rs/);
    ipc.gitStatus.mockResolvedValue({ ...status([]), branch: "main" });

    await userEvent.click(screen.getByRole("button", { name: "Branch feature/x" }));
    await userEvent.click(await screen.findByRole("option", { name: "main" }));

    expect(await screen.findByRole("button", { name: "Branch main" })).toBeInTheDocument();
    expect(screen.getByText("No changes")).toBeInTheDocument();
  });

  it("reads the repository again on refresh", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} />);
    await row(/main\.rs/);
    ipc.gitStatus.mockResolvedValue(status([]));

    await userEvent.click(screen.getByRole("button", { name: "Refresh changes" }));

    expect(await screen.findByText("No changes")).toBeInTheDocument();
  });

  it.each([
    ["outside a repository", () => ipc.gitStatus.mockResolvedValue(null), "Not a git repository"],
    ["when git cannot be read", () => ipc.gitStatus.mockRejectedValue("cannot run git"), "cannot run git"],
  ])("says so %s", async (_case, arrange, message) => {
    arrange();
    render(<ChangesView root="/code/api" onOpen={onOpen} />);
    expect(await screen.findByText(message)).toBeInTheDocument();
  });
});
