import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangedFile, GitStatus, Workspace } from "../../lib/tauri";
import { useGitStore } from "../../store/useGitStore";
import { GitButton } from "./GitButton";

const ipc = vi.hoisted(() => ({ gitCommit: vi.fn(), gitPull: vi.fn(), gitPullAndPush: vi.fn(), gitPush: vi.fn(), gitStatus: vi.fn(), gitUpdateFromMain: vi.fn() }));
vi.mock("../../lib/tauri", () => ipc);

const workspace: Workspace = { id: "w1", name: "api", path: "/code/api", archived: false };
const file = (path: string, change: Partial<ChangedFile> = {}): ChangedFile => ({ path, oldPath: null, kind: "modified", staged: null, unstaged: { added: 1, removed: 0 }, ...change });
const status: GitStatus = { branch: "main", upstream: "origin/main", ahead: 0, behind: 0, prefix: "", files: [file("a"), file("new", { oldPath: "old", kind: "renamed" })] };

const dialog = () => screen.queryByRole("dialog", { name: "Commit changes" });
const message = () => screen.getByRole("textbox", { name: "Message" });
const commit = () => within(dialog() as HTMLElement).getByRole("button", { name: "Commit" });

async function open(): Promise<void> {
  await act(async () => {
    render(<GitButton workspace={workspace} />);
  });
  await userEvent.click(screen.getByRole("button", { name: "Commit" }));
}

describe("CommitDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useGitStore.setState(useGitStore.getInitialState());
    ipc.gitStatus.mockResolvedValue(status);
    ipc.gitCommit.mockResolvedValue("1 file changed");
    ipc.gitPush.mockResolvedValue("pushed");
  });

  it("lists every change, all chosen, and reads the status again", async () => {
    await open();

    expect(screen.getByRole("checkbox", { name: "a" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "old → new" })).toBeChecked();
    expect(ipc.gitStatus).toHaveBeenCalledTimes(2);
  });

  it("commits the chosen files with the message as written, and closes", async () => {
    await open();
    await userEvent.click(screen.getByRole("checkbox", { name: "old → new" }));
    await userEvent.type(message(), "Subject{Enter}{Enter}Body");

    await userEvent.click(commit());

    expect(ipc.gitCommit).toHaveBeenCalledWith("/code/api", ["a"], "Subject\n\nBody");
    expect(ipc.gitPush).not.toHaveBeenCalled();
    expect(dialog()).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("1 file changed");
  });

  it("commits and then pushes", async () => {
    await open();
    await userEvent.type(message(), "Subject");

    await userEvent.click(screen.getByRole("button", { name: "Commit and push" }));

    expect(ipc.gitPush).toHaveBeenCalledWith("/code/api");
    expect(ipc.gitCommit.mock.invocationCallOrder[0]).toBeLessThan(ipc.gitPush.mock.invocationCallOrder[0]);
    expect(screen.getByRole("status")).toHaveTextContent("pushed");
  });

  it("needs a chosen file and a message", async () => {
    await open();
    expect(commit()).toBeDisabled();
    await userEvent.type(message(), "  ");
    expect(commit()).toBeDisabled();

    await userEvent.type(message(), "Subject");
    expect(commit()).toBeEnabled();
    await userEvent.click(screen.getByRole("checkbox", { name: "a" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "old → new" }));
    expect(commit()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Commit and push" })).toBeDisabled();
  });

  it("stays open with the message and git's error when the commit fails", async () => {
    ipc.gitCommit.mockRejectedValue("lint failed");
    await open();
    await userEvent.type(message(), "Subject");

    await userEvent.click(screen.getByRole("button", { name: "Commit and push" }));

    expect(within(dialog() as HTMLElement).getByRole("alert")).toHaveTextContent("lint failed");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(message()).toHaveValue("Subject");
    expect(ipc.gitPush).not.toHaveBeenCalled();
  });

  it("forgets the error of an earlier action", async () => {
    useGitStore.setState({ runs: { "/code/api": { running: false, output: null, error: "old failure" } } });

    await open();

    expect(screen.queryByText("old failure")).not.toBeInTheDocument();
  });

  it.each(["Cancel", "Escape"])("closes on %s without committing", async (way) => {
    await open();

    if (way === "Escape") await userEvent.keyboard("{Escape}");
    else await userEvent.click(screen.getByRole("button", { name: way }));

    expect(dialog()).not.toBeInTheDocument();
    expect(ipc.gitCommit).not.toHaveBeenCalled();
  });

  it("cannot be left while it commits", async () => {
    let finish: (said: string) => void = () => {};
    ipc.gitCommit.mockImplementation(() => new Promise<string>((resolve) => (finish = resolve)));
    await open();
    await userEvent.type(message(), "Subject");

    await userEvent.click(commit());
    await userEvent.keyboard("{Escape}");

    const shown = within(dialog() as HTMLElement);
    expect(shown.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(shown.getByRole("button", { name: "Close" })).toBeDisabled();
    expect(commit()).toBeDisabled();

    await act(async () => finish("done"));
    expect(dialog()).not.toBeInTheDocument();
  });

  it("pushes without leaving room for a second commit while the status is read", async () => {
    await open();
    await userEvent.type(message(), "Subject");
    ipc.gitStatus.mockImplementation(() => new Promise(() => {}));

    await userEvent.click(screen.getByRole("button", { name: "Commit and push" }));

    expect(ipc.gitPush).toHaveBeenCalledWith("/code/api");
    expect(dialog()).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Git actions" })).toBeDisabled();
  });
});
