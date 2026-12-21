import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangedFile, GitStatus } from "../../../lib/tauri";
import { useGitStore } from "../../../store/useGitStore";
import { useLineSelection } from "../../../store/useLineSelection";
import { ChangesView } from "./ChangesView";

const ipc = vi.hoisted(() => ({
  gitStatus: vi.fn(),
  gitDiff: vi.fn(async () => "@@ -1 +1 @@\n-old\n+new\n"),
  gitDiffHead: vi.fn(async () => "@@ -1 +1 @@\n-old\n+new\n"),
  gitBranches: vi.fn(async () => ({ current: "feature/x", local: ["feature/x", "main"], remote: [] })),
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
}));
vi.mock("../../../lib/tauri", () => ipc);

const files: ChangedFile[] = [
  { path: "src/main.rs", oldPath: null, kind: "modified", staged: { added: 3, removed: 1 }, unstaged: { added: 2, removed: 0 } },
  { path: "docs/after.md", oldPath: "docs/before.md", kind: "renamed", staged: { added: 0, removed: 0 }, unstaged: null },
  { path: "logo.png", oldPath: null, kind: "untracked", staged: null, unstaged: { added: null, removed: null } },
];
const status = (changes: ChangedFile[]): GitStatus => ({ branch: "feature/x", upstream: "origin/feature/x", ahead: 2, behind: 1, files: changes });

const onOpen = vi.fn();
const onOpenCommit = vi.fn();
const row = (name: RegExp) => screen.findByRole("button", { name });
const summary = () => screen.getByRole("group", { name: "Summary" });

describe("ChangesView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useGitStore.setState(useGitStore.getInitialState());
    useLineSelection.setState(useLineSelection.getInitialState());
    ipc.gitStatus.mockResolvedValue(status(files));
    ipc.gitStashed.mockResolvedValue(0);
    ipc.gitRestoreStash.mockResolvedValue(undefined);
  });

  it("shows the branch, the totals and the changed files by folder", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);

    expect(await row(/main\.rs.*\+5.*-1/)).toBeInTheDocument();
    expect(screen.getByText("feature/x")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pull origin.*1 commit behind/ })).toBeInTheDocument();
    expect(summary()).toHaveTextContent("+5 -1");
    expect(screen.getByRole("button", { name: /^src.*\+5.*-1/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /docs\/before\.md → after\.md/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /logo\.png/ })).not.toHaveTextContent("+");
    expect(ipc.gitStatus).toHaveBeenCalledWith("/code/api");
  });

  it("marks each file at the end of its row with a square for what happened to it, not with a letter", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);
    const mark = async (name: RegExp) => (await row(name)).closest("[data-change]")?.querySelector("svg[data-status]");

    expect(await mark(/main\.rs/)).toHaveClass("lucide-square-dot");
    expect(await mark(/logo\.png/)).toHaveClass("lucide-square-plus");
    expect(await mark(/before\.md/)).toHaveClass("lucide-square-arrow-right");
    expect(await row(/main\.rs/)).not.toHaveTextContent(/^M/);
  });

  it("says in words what happened to each file, besides the square that shows it", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);
    const changeOf = async (name: RegExp) => (await row(name)).closest("[data-change]");

    expect(await changeOf(/main\.rs/)).toHaveTextContent("modified");
    expect(await changeOf(/logo\.png/)).toHaveTextContent("untracked");
    expect(await changeOf(/before\.md/)).toHaveTextContent("renamed");
  });

  it("gives Changes and History an icon each, which stays when a narrow panel hides their names", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);
    await row(/main\.rs/);

    for (const name of [/^Changes/, /^History/]) {
      const tab = screen.getByRole("tab", { name });
      expect(tab.querySelector("svg")).not.toBeNull();
      expect(tab).toHaveAttribute("title");
    }
  });

  it("names a folder by its whole path, with its files right under it and no folders inside", async () => {
    const deep: ChangedFile = { path: "src/components/Panel/Tab.tsx", oldPath: null, kind: "modified", staged: null, unstaged: { added: 4, removed: 1 } };
    ipc.gitStatus.mockResolvedValue(status([deep, files[0]]));
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);

    const group = await screen.findByRole("button", { name: /^src\/components\/Panel.*\+4.*-1/ });
    expect(group).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /Tab\.tsx/ })).toHaveAttribute("title", "src/components/Panel/Tab.tsx");
    expect(screen.queryByRole("button", { name: /^components/ })).not.toBeInTheDocument();
  });

  it("draws a guide line down each open folder of the changes", async () => {
    const { container } = render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);
    await row(/main\.rs/);
    // `src` and `docs` are open.
    expect(container.querySelectorAll("[data-guide]")).toHaveLength(2);

    await userEvent.click(screen.getByRole("button", { name: /^src/ }));
    expect(container.querySelectorAll("[data-guide]")).toHaveLength(1);
  });

  it("filters the files and totals, and closes a folder", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);
    await row(/main\.rs/);

    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Filter changes" }), "staged");
    expect(summary()).toHaveTextContent("+3 -1");
    expect(screen.queryByRole("button", { name: /logo\.png/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /^src/ }));
    expect(screen.queryByRole("button", { name: /main\.rs/ })).not.toBeInTheDocument();
  });

  it("asks for the diff of the chosen file with the filter in use", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);
    await row(/main\.rs/);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Filter changes" }), "staged");

    await userEvent.click(screen.getByRole("button", { name: /main\.rs/ }));

    expect(onOpen).toHaveBeenCalledWith("src/main.rs", "staged");
    expect(ipc.gitDiff).not.toHaveBeenCalled();
  });

  it("reads the repository again after switching branches", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);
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
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);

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
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);

    await userEvent.click(await screen.findByRole("button", { name: "Restore" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("conflict in a");
    expect(screen.getByText(/1 changed file was left on/)).toBeInTheDocument();
  });

  it("shows no offer when nothing was left", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);
    await row(/main\.rs/);

    expect(screen.queryByRole("button", { name: "Restore" })).not.toBeInTheDocument();
  });

  it("reads the repository again on refresh", async () => {
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);
    await row(/main\.rs/);
    ipc.gitStatus.mockResolvedValue(status([]));

    await userEvent.click(screen.getByRole("button", { name: "Refresh changes" }));

    expect(await screen.findByText("No changes")).toBeInTheDocument();
  });

  describe("tabs", () => {
    it("counts the changes and switches to the history of the branch", async () => {
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);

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
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);
      ipc.gitStatus.mockClear();

      await userEvent.click((await inRow(/logo\.png/)).getByRole("button", { name: "Stage" }));

      expect(ipc.gitStage).toHaveBeenCalledWith("/code/api", ["logo.png"]);
      await vi.waitFor(() => expect(ipc.gitStatus).toHaveBeenCalledTimes(1));
    });

    it("offers each action only where it applies", async () => {
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);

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
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);

      await userEvent.click((await inRow(/after\.md/)).getByRole("button", { name: "Unstage" }));

      expect(ipc.gitUnstage).toHaveBeenCalledWith("/code/api", ["docs/after.md"]);
    });

    it("discards a file only once it is confirmed", async () => {
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);
      const discard = (await inRow(/logo\.png/)).getByRole("button", { name: "Discard changes" });

      ipc.confirmDiscard.mockResolvedValueOnce(false);
      await userEvent.click(discard);
      expect(ipc.confirmDiscard).toHaveBeenCalledWith("logo.png");
      expect(ipc.gitDiscard).not.toHaveBeenCalled();

      await userEvent.click(discard);
      expect(ipc.gitDiscard).toHaveBeenCalledWith("/code/api", ["logo.png"]);
    });

    it("stages, unstages and discards every file in view from the summary", async () => {
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);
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
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);

      await userEvent.click(await within(await screen.findByRole("group", { name: "Summary" })).findByRole("button", { name: "Discard all" }));

      expect(ipc.confirmDiscard).toHaveBeenCalledWith("1 file");
    });

    it("leaves out of the summary actions what the filter hides", async () => {
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);
      await row(/main\.rs/);
      await userEvent.selectOptions(screen.getByRole("combobox", { name: "Filter changes" }), "staged");

      expect(within(summary()).queryByRole("button", { name: "Stage all" })).not.toBeInTheDocument();
      expect(within(summary()).queryByRole("button", { name: "Discard all" })).not.toBeInTheDocument();
      expect(within(summary()).getByRole("button", { name: "Unstage all" })).toBeInTheDocument();
    });

    it("says why an action failed, and lets the message go", async () => {
      ipc.gitStage.mockRejectedValueOnce("'logo.png' is in conflict");
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);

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
    render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);
    expect(await screen.findByText(message)).toBeInTheDocument();
  });
  describe("committing", () => {
    const box = () => screen.getByRole("group", { name: "Commit" });
    const commitButton = (name: RegExp) => within(box()).getByRole("button", { name });

    it("ticks every file at first and counts them in the button", async () => {
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);

      expect(await screen.findByRole("checkbox", { name: "3 changed files" })).toBeChecked();
      expect(screen.getByRole("checkbox", { name: "Include src/main.rs" })).toBeChecked();
      expect(commitButton(/Commit 3 files to feature\/x/)).toBeDisabled();
    });

    it("unticks a file, a folder or all of them", async () => {
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);
      const all = await screen.findByRole("checkbox", { name: "3 changed files" });

      await userEvent.click(screen.getByRole("checkbox", { name: "Include src/main.rs" }));
      expect(all).toHaveProperty("indeterminate", true);
      expect(commitButton(/Commit 2 files/)).toBeInTheDocument();

      await userEvent.click(screen.getByRole("checkbox", { name: "Include folder docs" }));
      expect(commitButton(/Commit 1 file to/)).toBeInTheDocument();

      await userEvent.click(all);
      expect(all).toBeChecked();
      expect(commitButton(/Commit 3 files/)).toBeInTheDocument();
      await userEvent.click(all);
      expect(all).not.toBeChecked();
      expect(commitButton(/Commit 0 files/)).toBeDisabled();
    });

    it("commits only the ticked files with the summary and the description", async () => {
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);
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
        render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);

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
        render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);

        expect(await screen.findByRole("checkbox", { name: "Include src/main.rs" })).not.toBeChecked();
        await userEvent.type(screen.getByRole("textbox", { name: "Summary" }), "Rest");
        await userEvent.click(commitButton(/Commit 2 files/));

        expect(ipc.gitCommit).toHaveBeenCalledWith("/code/api", ["docs/after.md", "logo.png"], "Rest", []);
      });

      it("puts back all the lines of a mixed file when it is ticked", async () => {
        leaveOut([1]);
        render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);

        await userEvent.click(await screen.findByRole("checkbox", { name: "Include src/main.rs" }));

        expect(useLineSelection.getState().picks["/code/api\0src/main.rs"].skipped.size).toBe(0);
        expect(screen.getByRole("checkbox", { name: "Include src/main.rs" })).toBeChecked();
      });
    });

    it("keeps what was written when the commit fails", async () => {
      ipc.gitCommit.mockRejectedValueOnce("hook refused");
      render(<ChangesView root="/code/api" onOpen={onOpen} onOpenCommit={onOpenCommit} />);

      await userEvent.type(await screen.findByRole("textbox", { name: "Summary" }), "Fix it");
      await userEvent.click(commitButton(/Commit 3 files/));

      expect(await screen.findByRole("alert")).toHaveTextContent("hook refused");
      expect(screen.getByRole("textbox", { name: "Summary" })).toHaveValue("Fix it");
    });
  });
});
