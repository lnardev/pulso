import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GitStatus, PrView, PullRequest, Reviews } from "../../../lib/tauri";
import { useBranchRequest } from "../../../store/useBranchRequest";
import { useGitStore } from "../../../store/useGitStore";
import { PullRequestView } from "./PullRequestView";

const ipc = vi.hoisted(() => ({
  prCurrent: vi.fn<() => Promise<PrView>>(),
  prOpenPage: vi.fn(async () => {}),
  prReviews: vi.fn<(cwd: string, number: number) => Promise<Reviews>>(),
  prPrefill: vi.fn(async () => ({ title: "feat: panel", base: "main", provider: "github" as const })),
  prCreate: vi.fn(async () => "https://github.com/me/site/pull/8"),
  gitPush: vi.fn(async () => ""),
  gitStatus: vi.fn<() => Promise<GitStatus | null>>(),
}));
vi.mock("../../../lib/tauri", () => ipc);

const onBranch: GitStatus = { branch: "feature/x", upstream: "origin/feature/x", ahead: 0, behind: 0, prefix: "", files: [] };
const request: PullRequest = { number: 7, title: "feat: panel", state: "open", draft: false, url: "https://github.com/me/site/pull/7", base: "main", checks: "passing" };
const found = (change: Partial<PullRequest> = {}): PrView => ({ provider: "github", request: { ...request, ...change } });

describe("PullRequestView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useGitStore.setState(useGitStore.getInitialState());
    useBranchRequest.setState(useBranchRequest.getInitialState());
    ipc.gitStatus.mockResolvedValue(onBranch);
    ipc.prCurrent.mockResolvedValue(found());
    ipc.prReviews.mockResolvedValue({ decision: null, reviewers: [] });
  });

  it("shows the request of the branch: its title, number, state, base and checks", async () => {
    render(<PullRequestView root="/code/api" />);

    expect(await screen.findByText("feat: panel")).toBeInTheDocument();
    expect(screen.getByText("#7")).toBeInTheDocument();
    expect(screen.getByText("Open")).toBeInTheDocument();
    expect(screen.getByText("into main")).toBeInTheDocument();
    expect(screen.getByText("feature/x")).toBeInTheDocument();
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

  it("says why the page could not be opened", async () => {
    ipc.prOpenPage.mockRejectedValueOnce("gh: not logged in");
    render(<PullRequestView root="/code/api" />);
    await userEvent.click(await screen.findByRole("button", { name: "Open on the web" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("gh: not logged in");
  });

  it("numbers a merge request with the mark of GitLab", async () => {
    ipc.prCurrent.mockResolvedValue({ provider: "gitlab", request });
    render(<PullRequestView root="/code/api" />);

    expect(await screen.findByText("!7")).toBeInTheDocument();
  });

  it("leaves what it reads for the rest of the panel, also after a refresh", async () => {
    render(<PullRequestView root="/code/api" />);
    await screen.findByText("feat: panel");
    ipc.prCurrent.mockResolvedValue(found({ title: "feat: renamed" }));

    await userEvent.click(screen.getByRole("button", { name: "Refresh pull request" }));

    expect(await screen.findByText("feat: renamed")).toBeInTheDocument();
    expect(useBranchRequest.getState().reads["/code/api\nfeature/x"]?.view?.request?.title).toBe("feat: renamed");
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

  it("reads it again on request, and when the branch changes", async () => {
    render(<PullRequestView root="/code/api" />);
    await screen.findByText("feat: panel");
    expect(ipc.prCurrent).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Refresh pull request" }));
    await vi.waitFor(() => expect(ipc.prCurrent).toHaveBeenCalledTimes(2));

    act(() => useGitStore.setState({ status: { ...onBranch, branch: "feature/y" } }));
    await vi.waitFor(() => expect(ipc.prCurrent).toHaveBeenCalledTimes(3));
  });

  const rows = () => within(screen.getByRole("list", { name: "Reviewers" })).getAllByRole("listitem").map((row) => row.textContent);

  it("says what was decided and where each reviewer stands", async () => {
    ipc.prReviews.mockResolvedValue({
      decision: "changesRequested",
      reviewers: [
        { name: "ana", verdict: "approved" },
        { name: "eve", verdict: "changesRequested" },
        { name: "di", verdict: "commented" },
        { name: "backend", verdict: "pending" },
      ],
    });
    render(<PullRequestView root="/code/api" />);

    await screen.findByRole("list", { name: "Reviewers" });
    expect(rows()).toEqual(["anaApproved", "eveChanges requested", "diCommented", "backendPending"]);
    expect(screen.getAllByText("Changes requested")).toHaveLength(2);
    expect(ipc.prReviews).toHaveBeenCalledWith("/code/api", 7);
    expect(ipc.prReviews).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["somebody was asked", [{ name: "ana", verdict: "pending" as const }]],
    ["there are only comments", [{ name: "di", verdict: "commented" as const }]],
  ])("says the review is pending when %s", async (_when, reviewers) => {
    ipc.prReviews.mockResolvedValue({ decision: null, reviewers });
    render(<PullRequestView root="/code/api" />);

    expect(await screen.findByText("Pending review")).toBeInTheDocument();
  });

  it.each(["approved" as const, "changesRequested" as const])("does not call it pending once somebody has %s", async (verdict) => {
    ipc.prReviews.mockResolvedValue({ decision: null, reviewers: [{ name: "ana", verdict }] });
    render(<PullRequestView root="/code/api" />);
    await screen.findByRole("list", { name: "Reviewers" });

    expect(screen.queryByText("Pending review")).not.toBeInTheDocument();
  });

  it.each([
    [["approved", "pending"] as const, "Approved", 2],
    [["approved", "changesRequested"] as const, "Changes requested", 2],
  ])("sums up %j as %s where the service decides nothing", async (verdicts, label, times) => {
    ipc.prReviews.mockResolvedValue({ decision: null, reviewers: verdicts.map((verdict) => ({ name: verdict, verdict })) });
    render(<PullRequestView root="/code/api" />);
    await screen.findByRole("list", { name: "Reviewers" });

    // Once for the request as a whole, once on the row of who said it.
    expect(screen.getAllByText(label)).toHaveLength(times);
  });

  it("says nothing of a review when nobody was asked", async () => {
    render(<PullRequestView root="/code/api" />);
    await screen.findByText("feat: panel");
    await act(() => vi.waitFor(() => expect(ipc.prReviews).toHaveBeenCalled()));

    expect(screen.queryByText("Pending review")).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Reviewers" })).not.toBeInTheDocument();
  });

  it("does not call a merged request pending", async () => {
    ipc.prCurrent.mockResolvedValue(found({ state: "merged" }));
    render(<PullRequestView root="/code/api" />);
    await screen.findByText("feat: panel");
    await act(() => vi.waitFor(() => expect(ipc.prReviews).toHaveBeenCalled()));

    expect(screen.queryByText("Pending review")).not.toBeInTheDocument();
  });

  it("asks for the reviews again on refresh, once", async () => {
    render(<PullRequestView root="/code/api" />);
    await vi.waitFor(() => expect(ipc.prReviews).toHaveBeenCalledTimes(1));
    ipc.prReviews.mockResolvedValue({ decision: "approved", reviewers: [] });

    await userEvent.click(screen.getByRole("button", { name: "Refresh pull request" }));

    expect(await screen.findByText("Approved")).toBeInTheDocument();
    expect(ipc.prReviews).toHaveBeenCalledTimes(2);
  });

  it("keeps the request on show when its reviews could not be read", async () => {
    ipc.prReviews.mockRejectedValue("HTTP 502");
    render(<PullRequestView root="/code/api" />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not read the reviews. HTTP 502");
    expect(screen.getByText("feat: panel")).toBeInTheDocument();
  });

  it("drops the reviews that answer after the branch has moved on", async () => {
    let answerLate: (reviews: Reviews) => void = () => {};
    ipc.prReviews.mockImplementationOnce(() => new Promise((resolve) => (answerLate = resolve)));
    render(<PullRequestView root="/code/api" />);
    await vi.waitFor(() => expect(ipc.prReviews).toHaveBeenCalled());
    ipc.prCurrent.mockResolvedValue(found({ number: 9 }));

    act(() => useGitStore.setState({ status: { ...onBranch, branch: "feature/y" } }));
    await screen.findByText("#9");
    await act(async () => answerLate({ decision: "approved", reviewers: [] }));

    expect(screen.queryByText("Approved")).not.toBeInTheDocument();
  });
});
