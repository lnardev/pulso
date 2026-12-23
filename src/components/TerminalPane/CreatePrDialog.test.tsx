import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GitStatus, Workspace } from "../../lib/tauri";
import { useBranchRequest } from "../../store/useBranchRequest";
import { useGitStore } from "../../store/useGitStore";
import { GitButton } from "./GitButton";

const ipc = vi.hoisted(() => ({ prCreate: vi.fn(), prPrefill: vi.fn(), gitPull: vi.fn(), gitPullAndPush: vi.fn(), gitPush: vi.fn(), gitStatus: vi.fn(), gitUpdateFromMain: vi.fn() }));
vi.mock("../../lib/tauri", () => ipc);

const ADDRESS = "https://github.com/me/api/pull/7";
const workspace: Workspace = { id: "w1", name: "api", path: "/code/api", archived: false };
const published: GitStatus = { branch: "feature/x", upstream: "origin/feature/x", ahead: 0, behind: 0, prefix: "", files: [] };

const dialog = () => screen.queryByRole("dialog", { name: "Create pull request" });
const inDialog = () => within(dialog() as HTMLElement);
const title = () => inDialog().getByRole("textbox", { name: "Title" });
const description = () => inDialog().getByRole("textbox", { name: "Description" });
const create = () => inDialog().getByRole("button", { name: "Create PR" });

async function open(status: GitStatus = published): Promise<void> {
  ipc.gitStatus.mockResolvedValue(status);
  await act(async () => {
    render(<GitButton workspace={workspace} />);
  });
  await userEvent.click(screen.getByRole("button", { name: "Git actions" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Create PR…" }));
}

describe("CreatePrDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useGitStore.setState(useGitStore.getInitialState());
    ipc.prPrefill.mockResolvedValue({ title: "feat: the last one", base: "main" });
    ipc.prCreate.mockResolvedValue(ADDRESS);
    ipc.gitPush.mockResolvedValue("pushed");
  });

  it("starts with the last commit's subject, no description and not as a draft", async () => {
    await open();

    expect(ipc.prPrefill).toHaveBeenCalledWith("/code/api");
    expect(title()).toHaveValue("feat: the last one");
    expect(description()).toHaveValue("");
    expect(inDialog().getByRole("checkbox", { name: "Draft" })).not.toBeChecked();
  });

  it("reads the request of the branch again once created, for the panel to show it", async () => {
    const reload = vi.fn(async () => {});
    useBranchRequest.setState({ reload });
    await open();

    await userEvent.click(create());

    expect(reload).toHaveBeenCalledWith("/code/api", "feature/x");
  });

  it("creates it with what was typed, closes, and shows its address to be copied", async () => {
    await open();
    await userEvent.clear(title());
    await userEvent.type(title(), "Better title");
    await userEvent.type(description(), "first{Enter}$(second)");
    await userEvent.click(inDialog().getByRole("checkbox", { name: "Draft" }));

    await userEvent.click(create());

    expect(ipc.prCreate).toHaveBeenCalledWith("/code/api", "Better title", "first\n$(second)", true);
    expect(ipc.gitPush).not.toHaveBeenCalled();
    expect(dialog()).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(ADDRESS);
    expect(screen.getByRole("status")).toHaveClass("select-text");
  });

  it.each([
    ["has no upstream", { upstream: null }],
    ["has commits to push", { ahead: 2 }],
  ])("pushes first when the branch %s", async (_why, change) => {
    await open({ ...published, ...change });

    await userEvent.click(create());

    expect(ipc.gitPush).toHaveBeenCalledWith("/code/api");
    expect(ipc.gitPush.mock.invocationCallOrder[0]).toBeLessThan(ipc.prCreate.mock.invocationCallOrder[0]);
  });

  it.each([
    ["the push", () => ipc.gitPush.mockRejectedValue("! [rejected] non-fast-forward"), "non-fast-forward", 0],
    ["gh", () => ipc.prCreate.mockRejectedValue(`a pull request already exists: ${ADDRESS}`), "already exists", 1],
  ])("stays open with the message when %s fails", async (_what, fail, message, creations) => {
    fail();
    await open({ ...published, ahead: 1 });
    await userEvent.type(description(), "kept");

    await userEvent.click(create());

    expect(inDialog().getByRole("alert")).toHaveTextContent(message);
    expect(description()).toHaveValue("kept");
    expect(ipc.prCreate).toHaveBeenCalledTimes(creations);
  });

  it("asks for a title", async () => {
    await open();
    await userEvent.clear(title());
    await userEvent.type(title(), "   ");
    expect(create()).toBeDisabled();
  });

  it("says why it cannot be opened from the base branch", async () => {
    await open({ ...published, branch: "main", upstream: "origin/main" });

    expect(create()).toBeDisabled();
    expect(dialog()).toHaveTextContent("You are on main, the base branch.");
  });

  it("speaks of a merge request when the repository is on GitLab", async () => {
    ipc.prPrefill.mockResolvedValue({ title: "feat: x", base: "main", provider: "gitlab" });
    ipc.gitStatus.mockResolvedValue(published);
    await act(async () => {
      render(<GitButton workspace={workspace} />);
    });
    await userEvent.click(screen.getByRole("button", { name: "Git actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Create PR…" }));

    const request = within(screen.getByRole("dialog", { name: "Create merge request" }));
    await userEvent.click(request.getByRole("button", { name: "Create MR" }));

    expect(ipc.prCreate).toHaveBeenCalledWith("/code/api", "feat: x", "", false);
  });

  it("keeps what was typed when the suggestion arrives late", async () => {
    let answer: (prefill: { title: string; base: string }) => void = () => {};
    ipc.prPrefill.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open();
    await userEvent.type(title(), "mine");

    await act(async () => answer({ title: "theirs", base: "main" }));

    expect(title()).toHaveValue("mine");
  });

  it("says so when the branch cannot be read", async () => {
    ipc.prPrefill.mockRejectedValue("not a git repository");
    await open();
    expect(inDialog().getByRole("alert")).toHaveTextContent("not a git repository");
  });

  it("cannot be left while the pull request is being created", async () => {
    ipc.prCreate.mockReturnValue(new Promise(() => {}));
    await open();

    await userEvent.click(create());
    await userEvent.keyboard("{Escape}");

    expect(inDialog().getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(inDialog().getByRole("button", { name: "Creating…" })).toBeDisabled();
  });
});
