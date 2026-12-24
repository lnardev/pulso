import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangedFile, GitStatus } from "../../../lib/tauri";
import { diffKey } from "../../../lib/changes";
import { useAppStore } from "../../../store/useAppStore";
import { useBranchRequest } from "../../../store/useBranchRequest";
import { useCommitDraft } from "../../../store/useCommitDraft";
import { useGitStore } from "../../../store/useGitStore";
import { useLineSelection } from "../../../store/useLineSelection";
import { ChangesView } from "./ChangesView";

const ipc = vi.hoisted(() => ({
  gitStatus: vi.fn(),
  prCurrent: vi.fn(),
  gitDiff: vi.fn(async () => "@@ -1 +1 @@\n-old\n+new\n"),
  gitDiffHead: vi.fn(async () => "@@ -1 +1 @@\n-old\n+new\n"),
  gitBranches: vi.fn(async () => ({ current: "feature/x", local: ["feature/x", "main"], remote: [], default: "main", recent: [], updated: {} })),
  gitCheckoutBranch: vi.fn(async () => {}),
  gitStashed: vi.fn(async () => 0),
  gitRestoreStash: vi.fn(async () => {}),
  gitStage: vi.fn(async () => ""),
  gitUnstage: vi.fn(async () => ""),
  gitDiscard: vi.fn(async () => ""),
  gitLog: vi.fn(async () => [{ hash: "c".repeat(40), subject: "Earlier work", author: "Ana", date: 1_700_000_000 }]),
  gitCommitFiles: vi.fn(async () => []),
  gitFetch: vi.fn(async () => ""),
  gitPull: vi.fn(async () => ""),
  gitPush: vi.fn(async () => ""),
  gitLastFetched: vi.fn(async () => null),
  gitCommit: vi.fn(async () => "[feature/x abc] done"),
  confirmDiscard: vi.fn(async () => true),
  confirmAbortMerge: vi.fn(async () => true),
  gitAbortMerge: vi.fn(async () => ""),
}));
vi.mock("../../../lib/tauri", () => ipc);

const files: ChangedFile[] = [
  { path: "src/main.rs", oldPath: null, kind: "modified", staged: { added: 3, removed: 1 }, unstaged: { added: 2, removed: 0 } },
  { path: "docs/after.md", oldPath: "docs/before.md", kind: "renamed", staged: { added: 0, removed: 0 }, unstaged: null },
  { path: "logo.png", oldPath: null, kind: "untracked", staged: null, unstaged: { added: null, removed: null } },
];
const status = (changes: ChangedFile[]): GitStatus => ({ branch: "feature/x", upstream: "origin/feature/x", ahead: 2, behind: 1, prefix: "", files: changes });

const onOpen = vi.fn();
const onOpenCommit = vi.fn();
const onOpenRequest = vi.fn();
const row = (name: RegExp) => screen.findByRole("button", { name });
const summary = () => screen.getByRole("group", { name: "Summary" });

describe("ChangesView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useGitStore.setState(useGitStore.getInitialState());
    useCommitDraft.setState(useCommitDraft.getInitialState());
    useBranchRequest.setState(useBranchRequest.getInitialState());
    useAppStore.setState(useAppStore.getInitialState());
    useLineSelection.setState(useLineSelection.getInitialState());
    ipc.gitStatus.mockResolvedValue(status(files));
    ipc.gitStashed.mockResolvedValue(0);
    ipc.gitRestoreStash.mockResolvedValue(undefined);
    ipc.prCurrent.mockResolvedValue({ provider: "github", request: null });
  });

  it("opens a file in conflict in the editor, as source, to solve it there", async () => {
    useAppStore.setState({ workspaces: [{ id: "w", name: "api", path: "/code/api", archived: false }], activeWorkspaceId: "w" });
    ipc.gitStatus.mockResolvedValue(status([{ path: "README.md", oldPath: null, kind: "conflicted", staged: null, unstaged: { added: null, removed: null } }]));
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);

    await userEvent.click(await row(/README\.md/));

    expect(useAppStore.getState().shownFile).toBe("/code/api/README.md");
    expect(useAppStore.getState().files).toEqual([expect.objectContaining({ path: "/code/api/README.md", source: true })]);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("opens a file in conflict from the top of the repository when the project is a folder inside it", async () => {
    useAppStore.setState({ workspaces: [{ id: "w", name: "app", path: "/code/repo/app", archived: false }], activeWorkspaceId: "w" });
    ipc.gitStatus.mockResolvedValue({ ...status([{ path: "app/x.ts", oldPath: null, kind: "conflicted", staged: null, unstaged: { added: null, removed: null } }]), prefix: "app/" });
    render(<ChangesView root="/code/repo/app" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);

    await userEvent.click(await row(/x\.ts/));

    expect(useAppStore.getState().shownFile).toBe("/code/repo/app/x.ts");
  });

  it("offers to abort a merge under way, once confirmed", async () => {
    ipc.gitStatus.mockResolvedValue({ ...status(files), merging: true });
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
    const abort = await screen.findByRole("button", { name: "Abort merge" });

    ipc.confirmAbortMerge.mockResolvedValueOnce(false);
    await userEvent.click(abort);
    expect(ipc.gitAbortMerge).not.toHaveBeenCalled();

    await userEvent.click(abort);
    expect(ipc.gitAbortMerge).toHaveBeenCalledWith("/code/api");
  });

  it("does not offer to abort without a merge", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
    await row(/main\.rs/);

    expect(screen.queryByRole("button", { name: "Abort merge" })).not.toBeInTheDocument();
  });

  it("shows the branch, the totals and the changed files", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);

    expect(await row(/main\.rs.*\+5.*-1/)).toBeInTheDocument();
    expect(screen.getByText("feature/x")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pull origin.*1 commit behind/ })).toBeInTheDocument();
    expect(summary()).toHaveTextContent("+5 -1");
    expect(screen.getByRole("button", { name: /docs\/before\.md\s*→\s*docs\/after\.md/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /logo\.png/ })).not.toHaveTextContent("+");
    expect(ipc.gitStatus).toHaveBeenCalledWith("/code/api");
  });

  it("marks each file at the end of its row with a square for what happened to it, not with a letter", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
    const mark = async (name: RegExp) => (await row(name)).closest("[data-change]")?.querySelector("svg[data-status]");

    expect(await mark(/main\.rs/)).toHaveClass("lucide-square-dot");
    expect(await mark(/logo\.png/)).toHaveClass("lucide-square-plus");
    expect(await mark(/before\.md/)).toHaveClass("lucide-square-arrow-right");
    expect(await row(/main\.rs/)).not.toHaveTextContent(/^M/);
  });

  it("says in words what happened to each file, besides the square that shows it", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
    const changeOf = async (name: RegExp) => (await row(name)).closest("[data-change]");

    expect(await changeOf(/main\.rs/)).toHaveTextContent("modified");
    expect(await changeOf(/logo\.png/)).toHaveTextContent("untracked");
    expect(await changeOf(/before\.md/)).toHaveTextContent("renamed");
  });

  it("gives Changes and History an icon each, which stays when a narrow panel hides their names", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
    await row(/main\.rs/);

    for (const name of [/^Changes/, /^History/]) {
      const tab = screen.getByRole("tab", { name });
      expect(tab.querySelector("svg")).not.toBeNull();
      expect(tab).toHaveAttribute("title");
    }
  });

  describe("flat list", () => {
    const changed = (path: string, more: Partial<ChangedFile> = {}): ChangedFile => ({ path, oldPath: null, kind: "modified", staged: null, unstaged: { added: 4, removed: 1 }, ...more });
    const show = async (changes: ChangedFile[]) => {
      ipc.gitStatus.mockResolvedValue(status(changes));
      const view = render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
      await screen.findByRole("checkbox", { name: `Include ${changes[0].path}` });
      return view;
    };
    const rows = (container: HTMLElement) => [...container.querySelectorAll("[data-change] button[title]:not(.icon-button)")];

    it("gives each file one row with its whole path, and no folder rows, folder boxes or guide lines", async () => {
      const { container } = await show([changed("src/components/Panel/Tab.tsx"), changed("src/main.rs")]);

      expect(rows(container).map((entry) => entry.querySelector("[data-path]")?.textContent)).toEqual(["src/components/Panel/Tab.tsx", "src/main.rs"]);
      expect(container.querySelector("[aria-expanded][title^='src']")).toBeNull();
      expect(container.querySelectorAll("[data-guide]")).toHaveLength(0);
      expect(screen.queryByRole("checkbox", { name: /folder/i })).not.toBeInTheDocument();
    });

    it("dims the folder and not the name", async () => {
      await show([changed("src/components/Tab.tsx")]);

      expect(screen.getByText("src/components/")).toHaveClass("text-muted");
      expect(screen.getByText("Tab.tsx")).not.toHaveClass("text-muted");
    });

    it("tells apart two files of the same name by their folders", async () => {
      const { container } = await show([changed("a/index.ts"), changed("b/index.ts")]);

      expect(rows(container).map((entry) => entry.querySelector("[data-path]")?.textContent)).toEqual(["a/index.ts", "b/index.ts"]);
    });

    it("shows both whole paths of a file renamed between folders", async () => {
      const { container } = await show([changed("guides/after.md", { kind: "renamed", oldPath: "docs/before.md" })]);

      expect(rows(container)[0].querySelector("[data-path]")).toHaveTextContent("docs/before.md → guides/after.md");
    });

    it.each([
      ["an untracked folder, by its name", "app/", "app"],
      ["a file of the root, with no folder", "README.md", "README.md"],
    ])("shows %s", async (_case, path, shown) => {
      const { container } = await show([changed(path, { kind: "untracked" })]);

      expect(rows(container)[0].querySelector("[data-path]")?.textContent).toBe(shown);
    });
  });

  it("filters the files and totals", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
    await row(/main\.rs/);

    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Filter changes" }), "staged");

    expect(summary()).toHaveTextContent("+3 -1");
    expect(screen.queryByRole("button", { name: /logo\.png/ })).not.toBeInTheDocument();
  });

  describe("the request of the branch", () => {
    const request = { number: 49, title: "feat", state: "open", draft: false, url: "u", base: "main", checks: "passing" };
    const show = () => render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
    const answer = (change: object = {}, provider = "github") => ipc.prCurrent.mockResolvedValue({ provider, request: { ...request, ...change } });
    const badge = () => screen.findByRole("button", { name: /request #49|request !49/i });

    it("shows its number and checks beside the branch, and opens it", async () => {
      answer();
      show();

      expect(await badge()).toHaveAccessibleName("Pull request #49, Checks passing");
      expect(await badge()).toHaveTextContent("#49");
      await userEvent.click(await badge());
      expect(onOpenRequest).toHaveBeenCalled();
    });

    it.each([
      ["merged", "Merged"],
      ["closed", "Closed"],
    ])("says in words that it is %s", async (state, word) => {
      answer({ state });
      show();

      expect(await badge()).toHaveTextContent(word);
    });

    it("calls it a merge request for GitLab", async () => {
      answer({ checks: null }, "gitlab");
      show();

      expect(await badge()).toHaveAccessibleName("Merge request !49");
    });

    it("is asked for once per branch, however often git is read", async () => {
      answer();
      const first = show();
      await badge();
      await act(() => useGitStore.getState().refresh("/code/api"));
      first.unmount();
      show();
      await badge();

      expect(ipc.prCurrent).toHaveBeenCalledTimes(1);
    });

    it("is asked for again by Refresh changes, so that one made elsewhere shows up", async () => {
      show();
      await row(/main\.rs/);
      answer();

      await userEvent.click(screen.getByRole("button", { name: "Refresh changes" }));

      expect(await badge()).toHaveTextContent("#49");
    });

    it("is asked for again on coming back to a branch", async () => {
      show();
      await row(/main\.rs/);
      const on = (branch: string) => act(() => useGitStore.setState({ status: { ...status(files), branch } }));
      on("main");
      answer();
      on("feature/x");

      expect(await badge()).toHaveTextContent("#49");
      expect(ipc.prCurrent).toHaveBeenCalledTimes(3);
    });

    it("does not show the one of the branch left behind", async () => {
      answer();
      show();
      await badge();
      ipc.prCurrent.mockResolvedValue({ provider: "github", request: null });
      act(() => useGitStore.setState({ status: { ...status(files), branch: "main" } }));

      await waitFor(() => expect(screen.queryByRole("button", { name: /request #49/i })).not.toBeInTheDocument());
      expect(ipc.prCurrent).toHaveBeenCalledTimes(2);
    });

    it.each([
      ["the branch has none", () => ipc.prCurrent.mockResolvedValue({ provider: "github", request: null })],
      ["it cannot be read", () => ipc.prCurrent.mockRejectedValue("gh is not installed")],
    ])("shows nothing when %s", async (_case, arrange) => {
      arrange();
      show();
      await row(/main\.rs/);
      await waitFor(() => expect(ipc.prCurrent).toHaveBeenCalled());

      expect(screen.queryByRole("button", { name: /request [#!]/i })).not.toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("marks the row of the diff that is open", async () => {
    useAppStore.setState({ shownFile: diffKey("src/main.rs", "all") });
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);

    expect(await row(/main\.rs/)).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: /logo\.png/ })).not.toHaveAttribute("aria-current");
  });

  it("asks for the diff of the chosen file with the filter in use", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
    await row(/main\.rs/);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Filter changes" }), "staged");

    await userEvent.click(screen.getByRole("button", { name: /main\.rs/ }));

    expect(onOpen).toHaveBeenCalledWith("src/main.rs", "staged");
    expect(ipc.gitDiff).not.toHaveBeenCalled();
  });

  it("reads the repository again after switching branches", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
    await row(/main\.rs/);
    ipc.gitStatus.mockResolvedValue({ ...status([]), branch: "main" });

    await userEvent.click(screen.getByRole("button", { name: "Branch feature/x" }));
    await userEvent.click(await screen.findByRole("option", { name: "main" }));
    await userEvent.click(screen.getByRole("button", { name: "Bring my changes" }));

    expect(await screen.findByRole("button", { name: "Branch main" })).toBeInTheDocument();
    expect(screen.getByText("No changes")).toBeInTheDocument();
  });

  it("offers to bring back the changes left on this branch, and stops offering once they are back", async () => {
    ipc.gitStashed.mockResolvedValue(2);
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);

    await screen.findByRole("button", { name: "Restore" });
    expect(screen.getByText(/2 changed files were left on/)).toHaveTextContent("feature/x");
    expect(ipc.gitStashed).toHaveBeenCalledWith("/code/api");

    ipc.gitStashed.mockResolvedValue(0);
    await userEvent.click(screen.getByRole("button", { name: "Restore" }));

    expect(ipc.gitRestoreStash).toHaveBeenCalledWith("/code/api");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Restore" })).not.toBeInTheDocument());
  });

  it("says why the left changes could not be brought back, and keeps the offer", async () => {
    ipc.gitStashed.mockResolvedValue(1);
    ipc.gitRestoreStash.mockRejectedValue("conflict in a");
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);

    await userEvent.click(await screen.findByRole("button", { name: "Restore" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("conflict in a");
    expect(screen.getByText(/1 changed file was left on/)).toBeInTheDocument();
  });

  it("shows no offer when nothing was left", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
    await row(/main\.rs/);

    expect(screen.queryByRole("button", { name: "Restore" })).not.toBeInTheDocument();
  });

  it("reads the repository again on refresh", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
    await row(/main\.rs/);
    ipc.gitStatus.mockResolvedValue(status([]));

    await userEvent.click(screen.getByRole("button", { name: "Refresh changes" }));

    expect(await screen.findByText("No changes")).toBeInTheDocument();
  });

  describe("tabs", () => {
    it("counts the changes and switches to the history of the branch", async () => {
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);

      const changes = await screen.findByRole("tab", { name: /Changes.*3/ });
      expect(changes).toHaveAttribute("aria-selected", "true");

      await userEvent.click(screen.getByRole("tab", { name: "History" }));

      expect(screen.getByRole("tab", { name: "History" })).toHaveAttribute("aria-selected", "true");
      expect(await screen.findByRole("button", { name: /Earlier work/ })).toBeInTheDocument();
      expect(screen.queryByRole("group", { name: "Commit" })).not.toBeInTheDocument();
      expect(ipc.gitLog).toHaveBeenCalledWith("/code/api", 100);

      await userEvent.click(changes);
      expect(screen.getByRole("group", { name: "Commit" })).toBeInTheDocument();
    });
  });

  describe("staging and discarding", () => {
    const inRow = async (name: RegExp) => within((await row(name)).closest("li") as HTMLElement);

    it("stages a file from its own row, then reads the repository again", async () => {
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
      ipc.gitStatus.mockClear();

      await userEvent.click((await inRow(/logo\.png/)).getByRole("button", { name: "Stage" }));

      expect(ipc.gitStage).toHaveBeenCalledWith("/code/api", ["logo.png"]);
      await vi.waitFor(() => expect(ipc.gitStatus).toHaveBeenCalledTimes(1));
    });

    it("offers each action only where it applies", async () => {
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);

      const both = await inRow(/main\.rs/);
      expect(both.getByRole("button", { name: "Stage" })).toBeInTheDocument();
      expect(both.getByRole("button", { name: "Unstage" })).toBeInTheDocument();
      expect(both.getByRole("button", { name: "Discard changes" })).toBeInTheDocument();
      const staged = await inRow(/after\.md/);
      expect(staged.getByRole("button", { name: "Unstage" })).toBeInTheDocument();
      expect(staged.queryByRole("button", { name: "Stage" })).not.toBeInTheDocument();
      expect(staged.queryByRole("button", { name: "Discard changes" })).not.toBeInTheDocument();
      const added = await inRow(/logo\.png/);
      expect(added.queryByRole("button", { name: "Unstage" })).not.toBeInTheDocument();
    });

    it("unstages a file from its row", async () => {
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);

      await userEvent.click((await inRow(/after\.md/)).getByRole("button", { name: "Unstage" }));

      expect(ipc.gitUnstage).toHaveBeenCalledWith("/code/api", ["docs/after.md"]);
    });

    it("discards a file only once it is confirmed", async () => {
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
      const discard = (await inRow(/logo\.png/)).getByRole("button", { name: "Discard changes" });

      ipc.confirmDiscard.mockResolvedValueOnce(false);
      await userEvent.click(discard);
      expect(ipc.confirmDiscard).toHaveBeenCalledWith("logo.png");
      expect(ipc.gitDiscard).not.toHaveBeenCalled();

      await userEvent.click(discard);
      expect(ipc.gitDiscard).toHaveBeenCalledWith("/code/api", ["logo.png"]);
    });

    it("stages, unstages and discards every file in view from the summary", async () => {
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
      await row(/main\.rs/);

      await userEvent.click(within(summary()).getByRole("button", { name: "Stage all" }));
      expect(ipc.gitStage).toHaveBeenCalledWith("/code/api", ["src/main.rs", "logo.png"]);

      await userEvent.click(within(summary()).getByRole("button", { name: "Unstage all" }));
      expect(ipc.gitUnstage).toHaveBeenCalledWith("/code/api", ["src/main.rs", "docs/after.md"]);

      await userEvent.click(within(summary()).getByRole("button", { name: "Discard all" }));
      expect(ipc.confirmDiscard).toHaveBeenCalledWith("2 files");
      expect(ipc.gitDiscard).toHaveBeenCalledWith("/code/api", ["src/main.rs", "logo.png"]);
    });

    it("names a single file in the confirmation of Discard all", async () => {
      ipc.gitStatus.mockResolvedValue(status([files[2]]));
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);

      await userEvent.click(await within(await screen.findByRole("group", { name: "Summary" })).findByRole("button", { name: "Discard all" }));

      expect(ipc.confirmDiscard).toHaveBeenCalledWith("1 file");
    });

    it("leaves out of the summary actions what the filter hides", async () => {
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
      await row(/main\.rs/);
      await userEvent.selectOptions(screen.getByRole("combobox", { name: "Filter changes" }), "staged");

      expect(within(summary()).queryByRole("button", { name: "Stage all" })).not.toBeInTheDocument();
      expect(within(summary()).queryByRole("button", { name: "Discard all" })).not.toBeInTheDocument();
      expect(within(summary()).getByRole("button", { name: "Unstage all" })).toBeInTheDocument();
    });

    it("says why an action failed, and lets the message go", async () => {
      ipc.gitStage.mockRejectedValueOnce("'logo.png' is in conflict");
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);

      await userEvent.click((await inRow(/logo\.png/)).getByRole("button", { name: "Stage" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("'logo.png' is in conflict");
      await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it.each([
    ["outside a repository", () => ipc.gitStatus.mockResolvedValue(null), "Not a git repository"],
    ["when git cannot be read", () => ipc.gitStatus.mockRejectedValue("cannot run git"), "cannot run git"],
  ])("says so %s", async (_case, arrange, message) => {
    arrange();
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
    expect(await screen.findByText(message)).toBeInTheDocument();
  });
  describe("the draft of a commit", () => {
    const view = (root = "/code/api") => render(<ChangesView root={root} onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
    const summaryField = () => screen.findByRole("textbox", { name: "Summary" });
    const box = (path: string) => screen.findByRole("checkbox", { name: `Include ${path}` });
    const write = async () => {
      await userEvent.type(await summaryField(), "Half done");
      await userEvent.type(screen.getByRole("textbox", { name: "Description" }), "Why.");
      await userEvent.click(await box("logo.png"));
    };

    it("is still there after leaving the view and coming back", async () => {
      const first = view();
      await write();
      first.unmount();
      view();

      expect(await summaryField()).toHaveValue("Half done");
      expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue("Why.");
      expect(await box("logo.png")).not.toBeChecked();
    });

    it("belongs to its own folder", async () => {
      const first = view();
      await write();
      first.unmount();
      const other = view("/code/web");

      expect(await summaryField()).toHaveValue("");
      expect(await box("logo.png")).toBeChecked();
      other.unmount();
      view();
      expect(await summaryField()).toHaveValue("Half done");
    });

    it("forgets the box of a file that stopped having changes, so it comes back ticked", async () => {
      view();
      await userEvent.click(await box("logo.png"));
      ipc.gitStatus.mockResolvedValue(status([files[0]]));
      await userEvent.click(screen.getByRole("button", { name: "Refresh changes" }));
      await waitFor(() => expect(screen.queryByRole("checkbox", { name: "Include logo.png" })).not.toBeInTheDocument());
      ipc.gitStatus.mockResolvedValue(status(files));
      await userEvent.click(screen.getByRole("button", { name: "Refresh changes" }));

      expect(await box("logo.png")).toBeChecked();
    });

    it("empties the text once committed, and keeps out what was unticked", async () => {
      view();
      await write();
      await userEvent.click(screen.getByRole("button", { name: /Commit 2 files/ }));

      await waitFor(async () => expect(await summaryField()).toHaveValue(""));
      expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue("");
      expect(await box("logo.png")).not.toBeChecked();
    });
  });

  it("counts a single file in the singular", async () => {
    ipc.gitStatus.mockResolvedValue(status([files[0]]));
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);

    expect(await screen.findByRole("checkbox", { name: "1 changed file" })).toBeInTheDocument();
  });

  describe("committing", () => {
    const box = () => screen.getByRole("group", { name: "Commit" });
    const commitButton = (name: RegExp) => within(box()).getByRole("button", { name });

    it("ticks every file at first and counts them in the button", async () => {
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);

      expect(await screen.findByRole("checkbox", { name: "3 changed files" })).toBeChecked();
      expect(screen.getByRole("checkbox", { name: "Include src/main.rs" })).toBeChecked();
      expect(commitButton(/Commit 3 files to feature\/x/)).toBeDisabled();
    });

    it("unticks a file or all of them", async () => {
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
      const all = await screen.findByRole("checkbox", { name: "3 changed files" });

      await userEvent.click(screen.getByRole("checkbox", { name: "Include src/main.rs" }));
      expect(all).toHaveProperty("indeterminate", true);
      expect(commitButton(/Commit 2 files/)).toBeInTheDocument();

      await userEvent.click(screen.getByRole("checkbox", { name: "Include docs/after.md" }));
      expect(commitButton(/Commit 1 file to/)).toBeInTheDocument();

      await userEvent.click(all);
      expect(all).toBeChecked();
      expect(commitButton(/Commit 3 files/)).toBeInTheDocument();
      await userEvent.click(all);
      expect(all).not.toBeChecked();
      expect(commitButton(/Commit 0 files/)).toBeDisabled();
    });

    it("commits only the ticked files with the summary and the description", async () => {
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);
      await userEvent.click(await screen.findByRole("checkbox", { name: "Include logo.png" }));

      await userEvent.type(screen.getByRole("textbox", { name: "Summary" }), "Fix it");
      await userEvent.type(screen.getByRole("textbox", { name: "Description" }), "Because.");
      await userEvent.click(commitButton(/Commit 2 files/));

      expect(ipc.gitCommit).toHaveBeenCalledWith("/code/api", ["src/main.rs", "docs/after.md"], "Fix it\n\nBecause.", []);
      expect(screen.getByRole("textbox", { name: "Summary" })).toHaveValue("");
    });

    describe("with lines left out", () => {
      const leaveOut = (ids: number[], path = "src/main.rs") => {
        useLineSelection.getState().show("/code/api", path, "the diff", 4);
        useLineSelection.getState().toggle("/code/api", path, ids);
      };

      it("shows the file as mixed and sends the lines left out with the commit", async () => {
        leaveOut([1, 2]);
        render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);

        expect(await screen.findByRole("checkbox", { name: "Include src/main.rs" })).toHaveProperty("indeterminate", true);
        expect(screen.getByRole("checkbox", { name: "3 changed files" })).toHaveProperty("indeterminate", true);
        await userEvent.type(screen.getByRole("textbox", { name: "Summary" }), "Part of it");
        await userEvent.click(commitButton(/Commit 3 files/));

        expect(ipc.gitCommit).toHaveBeenCalledWith("/code/api", ["src/main.rs", "docs/after.md", "logo.png"], "Part of it", [
          { path: "src/main.rs", diff: "the diff", skipped: [1, 2] },
        ]);
        expect(useLineSelection.getState().picks).toEqual({});
      });

      it("counts a file with every line left out as unticked", async () => {
        leaveOut([0, 1, 2, 3]);
        render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);

        expect(await screen.findByRole("checkbox", { name: "Include src/main.rs" })).not.toBeChecked();
        await userEvent.type(screen.getByRole("textbox", { name: "Summary" }), "Rest");
        await userEvent.click(commitButton(/Commit 2 files/));

        expect(ipc.gitCommit).toHaveBeenCalledWith("/code/api", ["docs/after.md", "logo.png"], "Rest", []);
      });

      it("puts back all the lines of a mixed file when it is ticked", async () => {
        leaveOut([1]);
        render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);

        await userEvent.click(await screen.findByRole("checkbox", { name: "Include src/main.rs" }));

        expect(useLineSelection.getState().picks["/code/api\0src/main.rs"].skipped.size).toBe(0);
        expect(screen.getByRole("checkbox", { name: "Include src/main.rs" })).toBeChecked();
      });
    });

    it("keeps what was written when the commit fails", async () => {
      ipc.gitCommit.mockRejectedValueOnce("hook refused");
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} onOpenRequest={onOpenRequest} />);

      await userEvent.type(await screen.findByRole("textbox", { name: "Summary" }), "Fix it");
      await userEvent.click(commitButton(/Commit 3 files/));

      expect(await screen.findByRole("alert")).toHaveTextContent("hook refused");
      expect(screen.getByRole("textbox", { name: "Summary" })).toHaveValue("Fix it");
    });
  });
});
