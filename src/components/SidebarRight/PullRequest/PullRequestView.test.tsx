import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GitStatus, PrList, PrView, PullRequest } from "../../../lib/tauri";
import { useGitStore } from "../../../store/useGitStore";
import { PullRequestView } from "./PullRequestView";

const ipc = vi.hoisted(() => ({
  prCurrent: vi.fn<() => Promise<PrView>>(),
  prOpenPage: vi.fn(async () => {}),
  prList: vi.fn<() => Promise<PrList>>(),
  prPrefill: vi.fn(async () => ({ title: "feat: panel", base: "main", provider: "github" as const })),
  prCreate: vi.fn(async () => "https://github.com/me/site/pull/8"),
  gitPush: vi.fn(async () => ""),
  gitStatus: vi.fn<() => Promise<GitStatus | null>>(),
}));
vi.mock("../../../lib/tauri", () => ipc);

const onBranch: GitStatus = { branch: "feature/x", upstream: "origin/feature/x", ahead: 0, behind: 0, files: [] };
const request: PullRequest = { number: 7, title: "feat: panel", state: "open", draft: false, url: "https://github.com/me/site/pull/7", base: "main", checks: "passing" };
const found = (change: Partial<PullRequest> = {}): PrView => ({ provider: "github", request: { ...request, ...change } });

describe("PullRequestView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useGitStore.setState(useGitStore.getInitialState());
    ipc.gitStatus.mockResolvedValue(onBranch);
    ipc.prCurrent.mockResolvedValue(found());
    ipc.prList.mockResolvedValue({ provider: "github", requests: [], more: false });
  });

  it("shows the request of the branch: its title, number, state, base and checks", async () => {
    render(<PullRequestView root="/code/api" />);

    expect(await screen.findByText("feat: panel")).toBeInTheDocument();
    expect(screen.getByText("#7")).toBeInTheDocument();
    expect(screen.getByText("Open")).toBeInTheDocument();
    expect(screen.getByText("into main")).toBeInTheDocument();
    expect(screen.getByText("Checks passing")).toBeInTheDocument();
    expect(ipc.prCurrent).toHaveBeenCalledWith("/code/api");
  });

  it.each([
    [{ draft: true }, "Draft"],
    [{ state: "merged" as const }, "Merged"],
    [{ state: "closed" as const }, "Closed"],
    [{ checks: "failing" as const }, "Checks failing"],
    [{ checks: "pending" as const }, "Checks running"],
  ])("says %j as %s", async (change, text) => {
    ipc.prCurrent.mockResolvedValue(found(change));
    render(<PullRequestView root="/code/api" />);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("leaves out the checks when there are none", async () => {
    ipc.prCurrent.mockResolvedValue(found({ checks: null }));
    render(<PullRequestView root="/code/api" />);
    await screen.findByText("feat: panel");
    expect(screen.queryByText(/^Checks/)).not.toBeInTheDocument();
  });

  it("opens the page of the request", async () => {
    render(<PullRequestView root="/code/api" />);
    await userEvent.click(await screen.findByRole("button", { name: "Open on the web" }));
    expect(ipc.prOpenPage).toHaveBeenCalledWith("/code/api");
  });

  it("offers to create one when the branch has none, and shows it once created", async () => {
    ipc.prCurrent.mockResolvedValueOnce({ provider: "github", request: null });
    render(<PullRequestView root="/code/api" />);
    expect(await screen.findByText("feature/x has no pull request yet")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Create pull request" }));
    await userEvent.click(await screen.findByRole("button", { name: "Create PR" }));

    expect(ipc.prCreate).toHaveBeenCalledWith("/code/api", "feat: panel", "", false);
    expect(await screen.findByText("#7")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("calls it a merge request for GitLab", async () => {
    ipc.prCurrent.mockResolvedValue({ provider: "gitlab", request: null });
    render(<PullRequestView root="/code/api" />);
    expect(await screen.findByText("feature/x has no merge request yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create merge request" })).toBeInTheDocument();
  });

  it("says why the request could not be read", async () => {
    ipc.prCurrent.mockRejectedValue("gh is not installed or not on your PATH");
    render(<PullRequestView root="/code/api" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("gh is not installed");
  });

  it("lists the open requests under it, and reads them again on refresh", async () => {
    render(<PullRequestView root="/code/api" />);
    expect(await screen.findByText("No open pull requests")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Refresh pull request" }));
    await vi.waitFor(() => expect(ipc.prList).toHaveBeenCalledTimes(2));
  });

  it("says a failure shared by both readings only once", async () => {
    ipc.prCurrent.mockRejectedValue("gh is not installed or not on your PATH");
    ipc.prList.mockRejectedValue("gh is not installed or not on your PATH");
    render(<PullRequestView root="/code/api" />);
    await vi.waitFor(() => expect(screen.queryByText("Loading…")).not.toBeInTheDocument());
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("lists nothing outside a repository", async () => {
    ipc.gitStatus.mockResolvedValue(null);
    render(<PullRequestView root="/code/api" />);
    expect(await screen.findByText("Not a git repository")).toBeInTheDocument();
    expect(ipc.prList).not.toHaveBeenCalled();
  });

  it("reads it again on request, and when the branch changes", async () => {
    render(<PullRequestView root="/code/api" />);
    await screen.findByText("feat: panel");
    expect(ipc.prCurrent).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Refresh pull request" }));
    await vi.waitFor(() => expect(ipc.prCurrent).toHaveBeenCalledTimes(2));

    act(() => useGitStore.setState({ status: { ...onBranch, branch: "feature/y" } }));
    await vi.waitFor(() => expect(ipc.prCurrent).toHaveBeenCalledTimes(3));
  });
});
