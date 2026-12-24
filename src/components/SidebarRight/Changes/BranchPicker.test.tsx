import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useGitStore } from "../../../store/useGitStore";
import { BranchPicker } from "./BranchPicker";

const ipc = vi.hoisted(() => ({ gitBranches: vi.fn(), gitCheckoutBranch: vi.fn(), gitDeleteBranch: vi.fn(), gitStatus: vi.fn(async () => null) }));
vi.mock("../../../lib/tauri", () => ipc);

const names = () => screen.queryAllByRole("option").map((option) => option.querySelector("[data-branch]")?.textContent);
const list = (change: object = {}) => ({ current: "main", local: ["feature/x", "main"], remote: ["origin/main", "origin/topic"], default: "main", recent: [], updated: {}, ...change });
const group = (name: string) => [...(screen.queryByRole("group", { name })?.querySelectorAll("[data-branch]") ?? [])].map((entry) => entry.textContent);
const search = () => screen.getByRole("textbox", { name: "Search branches" });

async function open(changes = 0): Promise<void> {
  render(<BranchPicker root="/code/api" current="main" changes={changes} />);
  await userEvent.click(screen.getByRole("button", { name: "Branch main" }));
  await screen.findByRole("option", { name: "main" });
}

describe("BranchPicker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useGitStore.setState(useGitStore.getInitialState());
    ipc.gitBranches.mockResolvedValue(list());
    ipc.gitCheckoutBranch.mockResolvedValue(undefined);
  });

  it("lists every branch, the current one first, and filters while typing", async () => {
    await open();
    expect(names()).toEqual(["main", "feature/x", "origin/topic"]);
    expect(screen.getByRole("option", { name: "main" })).toHaveAttribute("aria-selected", "true");

    await userEvent.type(search(), "FEAT");
    expect(names()).toEqual(["feature/x"]);
  });

  it("ticks the current branch only, and gives every branch an icon", async () => {
    await open();
    const ticked = screen.getAllByRole("option").filter((option) => option.querySelector(".lucide-check"));

    expect(ticked.map((option) => option.querySelector("[data-branch]")?.textContent)).toEqual(["main"]);
    for (const option of screen.getAllByRole("option")) expect(option.querySelector(".lucide-git-branch")).not.toBeNull();
  });

  describe("in groups", () => {
    const many = { current: "topic-b", local: ["main", "old", "topic-a", "topic-b", "zed"], remote: ["origin/main", "origin/old", "origin/review"], recent: ["topic-b", "topic-a"] };
    const show = async (change: object = {}) => {
      ipc.gitBranches.mockResolvedValue(list({ ...many, ...change }));
      render(<BranchPicker root="/code/api" current="topic-b" changes={0} />);
      await userEvent.click(screen.getByRole("button", { name: "Branch topic-b" }));
      await screen.findAllByRole("option", { name: /main/ });
    };

    it("puts the default first, then the recent ones as visited, then the others by name", async () => {
      await show();

      expect(group("Default")).toEqual(["main"]);
      expect(group("Recent")).toEqual(["topic-b", "topic-a"]);
      expect(group("Other")).toEqual(["old", "origin/review", "zed"]);
      expect(screen.getByRole("option", { name: /topic-b/ }).querySelector(".lucide-check")).not.toBeNull();
    });

    it("says when each one had its last commit", async () => {
      await show({ updated: { main: Date.now() / 1000 - 2 * 86_400, "origin/review": Date.now() / 1000 - 3 * 3600 } });

      expect(screen.getByRole("option", { name: /main/ })).toHaveTextContent("2 days ago");
      expect(screen.getByRole("option", { name: /origin\/review/ })).toHaveTextContent("3 hours ago");
      expect(screen.getByRole("option", { name: /zed/ })).not.toHaveTextContent("ago");
    });

    it("leaves out the heading of a group with nothing to show", async () => {
      await show();
      await userEvent.type(search(), "zed");

      expect(screen.queryByRole("group", { name: "Default" })).not.toBeInTheDocument();
      expect(screen.queryByRole("group", { name: "Recent" })).not.toBeInTheDocument();
      expect(group("Other")).toEqual(["zed"]);
    });

    it("has no default group when the repository has no main branch", async () => {
      await show({ default: null });

      expect(screen.queryByRole("group", { name: "Default" })).not.toBeInTheDocument();
      expect(group("Other")).toContain("main");
    });

    it("offers the default from the remote when there is no local one", async () => {
      await show({ local: ["topic-b"], remote: ["origin/main"], recent: [] });

      expect(group("Default")).toEqual(["origin/main"]);
      expect(group("Other")).toEqual(["topic-b"]);
    });

    it("does not take a branch whose name only ends like the default for it", async () => {
      await show({ local: ["feature/main", "topic-b"], remote: ["origin/main"], recent: [] });

      expect(group("Default")).toEqual(["origin/main"]);
      expect(group("Other")).toEqual(["feature/main", "topic-b"]);
    });
  });

  it("dims what is behind while open, and a click there closes it", async () => {
    await open();
    const dimmed = document.querySelector("[data-backdrop]");
    expect(dimmed).not.toBeNull();

    await userEvent.click(dimmed!);

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(document.querySelector("[data-backdrop]")).toBeNull();
  });

  it("switches to the chosen branch and closes", async () => {
    await open();
    await userEvent.click(screen.getByRole("option", { name: "origin/topic" }));

    expect(ipc.gitCheckoutBranch).toHaveBeenCalledWith("/code/api", "origin/topic", false, false);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("only closes when the current branch is chosen", async () => {
    await open();
    await userEvent.click(screen.getByRole("option", { name: "main" }));

    expect(ipc.gitCheckoutBranch).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("offers to create a branch that does not exist yet", async () => {
    await open();
    await userEvent.type(search(), "feature/y");
    await userEvent.click(screen.getByRole("button", { name: "Create branch feature/y" }));

    expect(ipc.gitCheckoutBranch).toHaveBeenCalledWith("/code/api", "feature/y", true, false);
  });

  it.each(["feature/x", "topic", "origin/topic"])("does not offer to create %s, which exists", async (name) => {
    await open();
    await userEvent.type(search(), name);
    expect(screen.queryByRole("button", { name: /Create branch/ })).not.toBeInTheDocument();
  });

  it("stays open with the reason when the switch is refused", async () => {
    ipc.gitCheckoutBranch.mockRejectedValue("error: your local changes would be overwritten");
    await open();
    await userEvent.click(screen.getByRole("option", { name: "feature/x" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("would be overwritten");
    expect(screen.getByRole("button", { name: "Branch main" })).toBeInTheDocument();
    expect(search()).toBeInTheDocument();
  });

  it("says why the branches cannot be listed", async () => {
    ipc.gitBranches.mockRejectedValue("cannot run git");
    render(<BranchPicker root="/code/api" current="main" changes={0} />);
    await userEvent.click(screen.getByRole("button", { name: "Branch main" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("cannot run git");
  });

  it.each([
    ["Escape", () => userEvent.keyboard("{Escape}")],
    ["a click outside", () => userEvent.click(document.body)],
  ])("closes on %s", async (_case, dismiss) => {
    await open();
    await dismiss();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("does not allow a second switch after closing, and shows the late failure", async () => {
    let fail = (_reason: string) => {};
    ipc.gitCheckoutBranch.mockImplementation(() => new Promise<void>((_resolve, reject) => (fail = reject)));
    await open();
    await userEvent.click(screen.getByRole("option", { name: "feature/x" }));
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Branch main" }));
    expect(await screen.findByRole("option", { name: "origin/topic" })).toBeDisabled();
    await userEvent.click(document.body);

    act(() => fail("error: would be overwritten"));

    expect(await screen.findByRole("alert")).toHaveTextContent("would be overwritten");
  });

  it("forgets a failure once the picker is closed", async () => {
    ipc.gitCheckoutBranch.mockRejectedValue("refused");
    await open();
    await userEvent.click(screen.getByRole("option", { name: "feature/x" }));
    await screen.findByRole("alert");

    await userEvent.click(document.body);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Branch main" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  describe("with changes not yet committed", () => {
    it("asks before switching, and does not switch until told to", async () => {
      await open(3);
      await userEvent.click(screen.getByRole("option", { name: "feature/x" }));

      const dialog = screen.getByRole("dialog", { name: "Switch to feature/x?" });
      expect(dialog).toHaveTextContent("3 changed files");
      expect(ipc.gitCheckoutBranch).not.toHaveBeenCalled();

      await userEvent.click(screen.getByRole("button", { name: "Bring my changes" }));

      expect(ipc.gitCheckoutBranch).toHaveBeenCalledWith("/code/api", "feature/x", false, false);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("puts the changes aside on this branch when asked to leave them", async () => {
      await open(3);
      await userEvent.click(screen.getByRole("option", { name: "feature/x" }));

      expect(screen.getByRole("dialog")).toHaveTextContent("main");
      await userEvent.click(screen.getByRole("button", { name: "Leave my changes" }));

      expect(ipc.gitCheckoutBranch).toHaveBeenCalledWith("/code/api", "feature/x", false, true);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("says file in the singular for one change", async () => {
      await open(1);
      await userEvent.click(screen.getByRole("option", { name: "feature/x" }));

      expect(screen.getByRole("dialog")).toHaveTextContent("1 changed file ");
    });

    it("stays on the branch when cancelled", async () => {
      await open(2);
      await userEvent.click(screen.getByRole("option", { name: "feature/x" }));
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(ipc.gitCheckoutBranch).not.toHaveBeenCalled();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(search()).toBeInTheDocument();
    });

    it("keeps the question open when it is clicked, which is outside the picker", async () => {
      await open(2);
      await userEvent.click(screen.getByRole("option", { name: "feature/x" }));
      await userEvent.click(screen.getByRole("dialog"));

      expect(screen.getByRole("dialog", { name: "Switch to feature/x?" })).toBeInTheDocument();
    });

    it("does not ask to create a branch, which starts from the same work", async () => {
      await open(2);
      await userEvent.type(search(), "feature/y");
      await userEvent.click(screen.getByRole("button", { name: "Create branch feature/y" }));

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(ipc.gitCheckoutBranch).toHaveBeenCalledWith("/code/api", "feature/y", true, false);
    });
  });

  describe("the new branch button", () => {
    const ask = async (changes = 0): Promise<void> => {
      render(<BranchPicker root="/code/api" current="main" changes={changes} />);
      await userEvent.click(screen.getByRole("button", { name: "New branch" }));
    };
    const field = () => screen.getByRole("textbox", { name: "Branch name" });

    it("creates the branch that is named, taking the changes without asking", async () => {
      await ask(2);
      await userEvent.type(field(), "  feature/y  {Enter}");

      expect(ipc.gitCheckoutBranch).toHaveBeenCalledWith("/code/api", "feature/y", true, false);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("creates nothing without a name, or when cancelled", async () => {
      await ask();
      expect(screen.getByRole("button", { name: "Create branch" })).toBeDisabled();
      await userEvent.type(field(), "   {Enter}");
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(ipc.gitCheckoutBranch).not.toHaveBeenCalled();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("shows why git refused the name", async () => {
      ipc.gitCheckoutBranch.mockRejectedValue("fatal: a branch named 'feature/x' already exists");
      await ask();
      await userEvent.type(field(), "feature/x{Enter}");

      expect(await screen.findByRole("alert")).toHaveTextContent("already exists");
    });
  });
});

describe("BranchPicker deleting a branch", () => {
  const remove = (name: string) => screen.queryByRole("button", { name: `Delete branch ${name}` });
  const dialog = () => screen.queryByRole("dialog");
  const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
  const ask = async () => {
    await open();
    await press("Delete branch feature/x");
  };

  beforeEach(() => {
    vi.clearAllMocks();
    useGitStore.setState(useGitStore.getInitialState());
    ipc.gitBranches.mockResolvedValue(list());
    ipc.gitDeleteBranch.mockResolvedValue(true);
  });

  it("is offered for a local branch other than the current and the main one", async () => {
    ipc.gitBranches.mockResolvedValue(list({ local: ["feature/x", "main", "trunk"], default: "trunk" }));
    await open();

    expect(remove("feature/x")).toBeInTheDocument();
    expect(remove("main")).not.toBeInTheDocument();
    expect(remove("trunk")).not.toBeInTheDocument();
    expect(remove("origin/topic")).not.toBeInTheDocument();
  });

  it("asks first, and cancelling deletes nothing", async () => {
    await ask();
    expect(dialog()).toHaveTextContent("feature/x");

    await press("Cancel");

    expect(dialog()).not.toBeInTheDocument();
    expect(ipc.gitDeleteBranch).not.toHaveBeenCalled();
  });

  it("deletes it once confirmed and reads the list again", async () => {
    await ask();
    ipc.gitBranches.mockResolvedValue(list({ local: ["main"] }));

    await press("Delete");

    expect(ipc.gitDeleteBranch.mock.calls).toEqual([["/code/api", "feature/x", false]]);
    expect(dialog()).not.toBeInTheDocument();
    expect(await screen.findByRole("option", { name: "main" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "feature/x" })).not.toBeInTheDocument();
  });

  it("asks again before losing commits that are not merged", async () => {
    ipc.gitDeleteBranch.mockResolvedValueOnce(false);
    await ask();

    await press("Delete");
    expect(dialog()).toHaveTextContent("not merged");

    await press("Delete anyway");
    expect(ipc.gitDeleteBranch.mock.calls.at(-1)).toEqual(["/code/api", "feature/x", true]);
    expect(dialog()).not.toBeInTheDocument();
  });

  it("does not force it with the second click of a double click", async () => {
    ipc.gitDeleteBranch.mockResolvedValueOnce(false);
    await ask();

    await userEvent.dblClick(screen.getByRole("button", { name: "Delete" }));

    expect(ipc.gitDeleteBranch.mock.calls).toEqual([["/code/api", "feature/x", false]]);
    expect(dialog()).toHaveTextContent("not merged");
  });

  it("leaves the keyboard on Cancel for the second question", async () => {
    ipc.gitDeleteBranch.mockResolvedValueOnce(false);
    await ask();

    await press("Delete");

    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  });

  it("says why git would not delete it", async () => {
    ipc.gitDeleteBranch.mockRejectedValue("used by worktree");
    await ask();

    await press("Delete");

    expect(await screen.findByRole("alert")).toHaveTextContent("used by worktree");
    expect(dialog()).toBeInTheDocument();
  });
});
