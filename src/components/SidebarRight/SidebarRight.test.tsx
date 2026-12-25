import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { diffKey } from "../../lib/changes";
import type { GitStatus } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";
import { useBranchRequest } from "../../store/useBranchRequest";
import { useGitStore } from "../../store/useGitStore";
import { SidebarRight } from "./SidebarRight";

const ipc = vi.hoisted(() => ({
  fsReadDir: vi.fn(async (path: string) => [{ name: "README.md", path: `${path}/README.md`, isDir: false }]),
  gitStatus: vi.fn<() => Promise<GitStatus | null>>(async () => null),
  gitDiff: vi.fn(async () => "@@ -0,0 +1 @@\n+new\n"),
  gitDiffHead: vi.fn(async () => "@@ -0,0 +1 @@\n+new\n"),
  gitFetch: vi.fn(async () => ""),
  gitPull: vi.fn(async () => ""),
  gitPush: vi.fn(async () => ""),
  gitLastFetched: vi.fn(async () => null),
  prCurrent: vi.fn(async () => ({ provider: "github" as const, request: null })),
  prReviews: vi.fn(async () => ({ decision: null, reviewers: [] })),
  prList: vi.fn(async () => ({ provider: "github" as const, requests: [], more: false })),
}));
vi.mock("../../lib/tauri", () => ipc);
// Colouring is `DiffCode`'s subject; here each line stays in one piece.
vi.mock("../../lib/highlight", () => ({ colorDiff: () => new Promise(() => {}) }));

const changed: GitStatus = {
  branch: "main",
  upstream: null,
  ahead: 0,
  behind: 0,
  prefix: "",
  files: [{ path: "a.ts", oldPath: null, kind: "modified", staged: null, unstaged: { added: 1, removed: 0 } }],
};
const tab = (name: string) => screen.getByRole("tab", { name });

describe("SidebarRight", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useGitStore.setState(useGitStore.getInitialState());
    useBranchRequest.setState(useBranchRequest.getInitialState());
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
    // The Git button of the header already reads it; a second read would only cost.
    expect(ipc.gitStatus).not.toHaveBeenCalled();
    expect(screen.getByRole("tab", { name: "Changes" })).toHaveTextContent(/^Changes$/);
  });

  it("says on the Changes tab how many files changed, without opening it", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    useGitStore.setState({ cwd: "/code/api", status: changed });
    render(<SidebarRight />);

    expect(await screen.findByRole("tab", { name: /Changes.*1\s*changed/ })).toHaveAttribute("aria-selected", "false");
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

  it("shows the tabs in order, and reads the pull request of the branch under its own", async () => {
    ipc.gitStatus.mockResolvedValue(changed);
    useAppStore.getState().addWorkspace("/code/api");
    render(<SidebarRight />);

    expect(screen.getAllByRole("tab").map((entry) => entry.getAttribute("title"))).toEqual(["Files", "Changes", "Pull request", "Tasks"]);
    expect(tab("Pull request")).toBeEnabled();
    await userEvent.click(tab("Pull request"));

    expect(await screen.findByText("main has no pull request yet")).toBeInTheDocument();
    expect(ipc.prCurrent).toHaveBeenCalledWith("/code/api");
  });

  it("lists the pull requests and issues of the repository under Tasks", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    render(<SidebarRight />);

    await userEvent.click(tab("Tasks"));

    expect(await screen.findByText("No open pull requests")).toBeInTheDocument();
    expect(tab("Issues")).toBeInTheDocument();
  });

  it("goes to the pull request from its number in Changes", async () => {
    ipc.gitStatus.mockResolvedValue(changed);
    ipc.prCurrent.mockResolvedValue({ provider: "github", request: { number: 49, title: "feat", state: "open", draft: false, url: "u", base: "main", checks: null } } as never);
    useAppStore.getState().addWorkspace("/code/api");
    render(<SidebarRight />);
    await userEvent.click(screen.getByRole("tab", { name: /^Changes/ }));

    await userEvent.click(await screen.findByRole("button", { name: "Pull request #49" }));

    expect(tab("Pull request")).toHaveAttribute("aria-selected", "true");
  });

  it("opens the chosen file's diff in the centre, leaving the panel on Changes", async () => {
    ipc.gitStatus.mockResolvedValue(changed);
    useAppStore.getState().addWorkspace("/code/api");
    render(<SidebarRight />);
    await userEvent.click(screen.getByRole("tab", { name: /^Changes/ }));

    await userEvent.click(await screen.findByRole("button", { name: /a\.ts/ }));

    expect(useAppStore.getState().shownFile).toBe(diffKey("a.ts", "all"));
    expect(screen.getAllByRole("tab", { name: /^Changes/ })[0]).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByText("+new")).not.toBeInTheDocument();
  });
});

describe("SidebarRight with several repositories", () => {
  const web: GitStatus = { ...changed, branch: "feature/web", files: [...changed.files, { ...changed.files[0], path: "page.ts" }] };
  const picker = () => screen.findByRole("button", { name: /^Repository / });
  const openChanges = () => userEvent.click(screen.getByRole("tab", { name: /^Changes/ }));
  const choose = async (name: RegExp) => {
    await userEvent.click(await picker());
    await userEvent.click(await screen.findByRole("menuitem", { name }));
  };
  const id = () => useAppStore.getState().workspaces[0].id;

  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useGitStore.setState(useGitStore.getInitialState());
    useBranchRequest.setState(useBranchRequest.getInitialState());
    ipc.prCurrent.mockResolvedValue({ provider: "github", request: null });
    ipc.gitStatus.mockImplementation((async (folder: string) => (folder === "/code/web" ? web : folder === "/code/api" ? changed : null)) as never);
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addFolder(id(), "/code/web");
  });

  it("offers each folder with its branch and changes, and counts them all on the Changes tab", async () => {
    useAppStore.getState().addFolder(id(), "/code/notes");
    render(<SidebarRight />);
    await openChanges();
    await userEvent.click(await picker());

    expect(await screen.findByRole("menuitem", { name: /^web\s*feature\/web \u00b7 2 changes$/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^api\s*main \u00b7 1 change$/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^notes\s*no repository$/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Changes.*3\s*changed/ })).toBeInTheDocument();
  });

  it("has no repository to choose under Files, which shows every folder", () => {
    render(<SidebarRight />);

    expect(screen.queryByRole("button", { name: /^Repository / })).not.toBeInTheDocument();
  });

  it("can be left from a folder that is not a repository", async () => {
    useAppStore.getState().addFolder(id(), "/code/notes");
    useAppStore.getState().selectRepo(id(), "/code/notes");
    render(<SidebarRight />);
    await openChanges();
    expect(await screen.findByText("Not a git repository")).toBeInTheDocument();

    await choose(/^api/);

    expect(await screen.findByRole("button", { name: /a\.ts/ })).toBeInTheDocument();
  });

  it("shows the chosen repository in Changes and in its pull request", async () => {
    render(<SidebarRight />);
    await openChanges();
    expect(await screen.findByRole("button", { name: /a\.ts/ })).toBeInTheDocument();

    await choose(/^web/);

    expect(await screen.findByRole("button", { name: /page\.ts/ })).toBeInTheDocument();
    await userEvent.click(tab("Pull request"));
    expect(await screen.findByText("feature/web has no pull request yet")).toBeInTheDocument();
    expect(ipc.prCurrent).toHaveBeenLastCalledWith("/code/web");
  });

  it("closes the diffs of the repository that is left, and keeps the open files", async () => {
    useAppStore.getState().openFile("/code/api/README.md");
    useAppStore.getState().openFile(diffKey("a.ts", "all"));
    render(<SidebarRight />);

    await openChanges();
    await choose(/^web/);

    expect(useAppStore.getState().files.map((file) => file.path)).toEqual(["/code/api/README.md"]);
  });

  it("goes back to the workspace's own folder when the chosen one is removed", async () => {
    render(<SidebarRight />);
    await openChanges();
    await choose(/^web/);
    act(() => useAppStore.getState().openFile(diffKey("page.ts", "all")));

    act(() => useAppStore.getState().removeFolder(id(), "/code/web"));

    expect(screen.queryByRole("button", { name: /^Repository / })).not.toBeInTheDocument();
    expect(useAppStore.getState().files).toEqual([]);
    await userEvent.click(screen.getByRole("tab", { name: /^Changes/ }));
    expect(await screen.findByRole("button", { name: /a\.ts/ })).toBeInTheDocument();
  });

  it("stops showing an added folder from the list, but never the workspace's own", async () => {
    render(<SidebarRight />);
    await openChanges();
    await userEvent.click(await picker());
    expect(screen.queryByRole("menuitem", { name: "Remove api" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("menuitem", { name: "Remove web" }));

    expect(useAppStore.getState().workspaces[0].folders).toEqual([]);
    expect(screen.queryByRole("button", { name: /^Repository / })).not.toBeInTheDocument();
  });
});
