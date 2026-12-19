import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GitStatus } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";
import { useGitStore } from "../../store/useGitStore";
import { SidebarRight } from "./SidebarRight";

const ipc = vi.hoisted(() => ({
  fsReadDir: vi.fn(async (path: string) => [{ name: "README.md", path: `${path}/README.md`, isDir: false }]),
  gitStatus: vi.fn<() => Promise<GitStatus | null>>(async () => null),
  gitDiff: vi.fn(async () => "@@ -0,0 +1 @@\n+new\n"),
}));
vi.mock("../../lib/tauri", () => ipc);
// Colouring is `DiffCode`'s subject; here each line stays in one piece.
vi.mock("../../lib/highlight", () => ({ colorDiff: () => new Promise(() => {}) }));

const changed: GitStatus = {
  branch: "main",
  upstream: null,
  ahead: 0,
  behind: 0,
  files: [{ path: "a.ts", oldPath: null, kind: "modified", staged: null, unstaged: { added: 1, removed: 0 } }],
};
const tab = (name: string) => screen.getByRole("tab", { name });
const prompt = "Choose a file in Changes to see its diff";

describe("SidebarRight", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useGitStore.setState(useGitStore.getInitialState());
    ipc.gitStatus.mockResolvedValue(null);
  });

  it("asks for a workspace when none is active", () => {
    render(<SidebarRight />);
    expect(screen.getByText("Open a workspace to browse files")).toBeInTheDocument();
    expect(ipc.fsReadDir).not.toHaveBeenCalled();
  });

  it("shows the files of the active workspace under the Files tab", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    render(<SidebarRight />);

    expect(screen.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("button", { name: "README.md" })).toBeInTheDocument();
    expect(ipc.fsReadDir).toHaveBeenCalledWith("/code/api");
    expect(ipc.gitStatus).not.toHaveBeenCalled();
  });

  it("reads the repository when Changes is opened, keeping the files as they were", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    render(<SidebarRight />);
    await screen.findByRole("button", { name: "README.md" });

    await userEvent.click(screen.getByRole("tab", { name: "Changes" }));

    expect(await screen.findByText("Not a git repository")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Changes" })).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(screen.getByRole("button", { name: "README.md" })).toBeVisible();
    expect(ipc.fsReadDir).toHaveBeenCalledTimes(1);
  });

  it("shows the tabs in order, with Pull request still unavailable", () => {
    render(<SidebarRight />);

    expect(screen.getAllByRole("tab").map((entry) => entry.textContent)).toEqual(["Files", "Changes", "Pull request", "Diff"]);
    expect(tab("Pull request")).toBeDisabled();
  });

  it("opens the chosen file in the Diff tab, and returns to Changes", async () => {
    ipc.gitStatus.mockResolvedValue(changed);
    useAppStore.getState().addWorkspace("/code/api");
    render(<SidebarRight />);
    await userEvent.click(tab("Changes"));

    await userEvent.click(await screen.findByRole("button", { name: /a\.ts/ }));

    expect(tab("Diff")).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText("+new")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Back to changes" }));
    expect(tab("Changes")).toHaveAttribute("aria-selected", "true");
    await userEvent.click(tab("Diff"));
    expect(await screen.findByText("+new")).toBeInTheDocument();
  });

  it("asks for a file when Diff has none, also after changing workspace", async () => {
    ipc.gitStatus.mockResolvedValue(changed);
    useAppStore.getState().addWorkspace("/code/api");
    render(<SidebarRight />);
    await userEvent.click(tab("Diff"));
    expect(await screen.findByText(prompt)).toBeInTheDocument();

    await userEvent.click(tab("Changes"));
    await userEvent.click(await screen.findByRole("button", { name: /a\.ts/ }));
    act(() => useAppStore.getState().addWorkspace("/code/web"));

    expect(await screen.findByText(prompt)).toBeInTheDocument();
  });

  it("says when the chosen file no longer has changes", async () => {
    ipc.gitStatus.mockResolvedValue(changed);
    useAppStore.getState().addWorkspace("/code/api");
    render(<SidebarRight />);
    await userEvent.click(tab("Changes"));
    await userEvent.click(await screen.findByRole("button", { name: /a\.ts/ }));

    act(() => useGitStore.setState({ status: { ...changed, files: [] } }));

    expect(screen.getByText("a.ts has no changes")).toBeInTheDocument();
  });
});
