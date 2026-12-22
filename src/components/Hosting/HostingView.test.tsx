import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IssueList, ListedIssue, ListedRequest, PrList } from "../../lib/tauri";
import { HostingView } from "./HostingView";

const ipc = vi.hoisted(() => ({
  prList: vi.fn<() => Promise<PrList>>(),
  prOpenPage: vi.fn(async () => {}),
  issueList: vi.fn<() => Promise<IssueList>>(),
  issueOpenPage: vi.fn(async () => {}),
}));
vi.mock("../../lib/tauri", () => ipc);

const request: ListedRequest = {
  number: 37,
  title: "Feat: readme",
  branch: "feature/readme",
  draft: false,
  checks: "pending",
  conflicts: false,
  review: null,
  author: "ana",
  description: "Explains how to start",
  updatedAt: "2020-01-01T00:00:00Z",
  reviewers: [],
};
const issue: ListedIssue = { number: 38, title: "prueba", author: "ana", description: "", assignees: ["bo"], updatedAt: "" };

describe("HostingView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ipc.prList.mockResolvedValue({ provider: "github", requests: [request], more: false });
    ipc.issueList.mockResolvedValue({ provider: "github", issues: [issue], more: false });
  });

  it("shows each open request with its context", async () => {
    render(<HostingView root="/code/api" />);

    const row = await screen.findByRole("listitem");
    expect(within(row).getByText("Feat: readme")).toBeInTheDocument();
    expect(within(row).getByText("ana")).toBeInTheDocument();
    expect(within(row).getByText("Pending")).toBeInTheDocument();
    expect(within(row).getByText(/years ago/)).toBeInTheDocument();
    expect(within(row).getByText("Explains how to start")).toBeInTheDocument();
    expect(ipc.issueList).not.toHaveBeenCalled();
  });

  it.each([
    [{ draft: true }, "Draft"],
    [{ conflicts: true }, "Conflicts"],
    [{ review: "approved" as const }, "Approved"],
    [{ reviewers: ["bo", "cy"] }, "Reviewers: bo, cy"],
    [{ checks: "passing" as const }, "Passing"],
    [{ checks: "failing" as const }, "Failing"],
  ])("says %j as %s", async (change, text) => {
    ipc.prList.mockResolvedValue({ provider: "github", requests: [{ ...request, ...change }], more: false });
    render(<HostingView root="/code/api" />);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("shows the open issues with their assignees and status", async () => {
    render(<HostingView root="/code/api" />);
    await userEvent.click(screen.getByRole("tab", { name: "Issues" }));

    const row = await screen.findByRole("listitem");
    expect(within(row).getByText("Assignees: bo")).toBeInTheDocument();
    expect(within(row).getByText("Open")).toBeInTheDocument();
  });

  it("lays the list out under its columns, naming the repository and the branch", async () => {
    render(<HostingView root="/code/api" />);

    const row = await screen.findByRole("listitem");
    expect(within(row).getByText("api")).toBeInTheDocument();
    expect(within(row).getByText("feature/readme")).toBeInTheDocument();
    for (const column of ["ID", "Title / context", "Reviewers", "Checks", "Merge", "Updated"]) {
      expect(screen.getByText(column)).toBeInTheDocument();
    }

    await userEvent.click(screen.getByRole("tab", { name: "Issues" }));
    expect(await screen.findByText("Assignees")).toBeInTheDocument();
    expect(screen.getByText("Status")).toBeInTheDocument();
    expect(screen.queryByText("Merge")).not.toBeInTheDocument();
  });

  it("opens the page of the chosen request or issue", async () => {
    render(<HostingView root="/code/api" />);
    await userEvent.click(await screen.findByRole("button", { name: /Feat: readme/ }));
    expect(ipc.prOpenPage).toHaveBeenCalledWith("/code/api", 37);

    await userEvent.click(screen.getByRole("tab", { name: "Issues" }));
    await userEvent.click(await screen.findByRole("button", { name: /prueba/ }));
    expect(ipc.issueOpenPage).toHaveBeenCalledWith("/code/api", 38);
  });

  it("says why a page could not be opened", async () => {
    ipc.prOpenPage.mockRejectedValueOnce("gh is not logged in");
    render(<HostingView root="/code/api" />);
    await userEvent.click(await screen.findByRole("button", { name: /Feat: readme/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("gh is not logged in");
  });

  it("says when there are none, when not all are shown and when they cannot be read", async () => {
    ipc.prList.mockResolvedValue({ provider: "gitlab", requests: [], more: false });
    ipc.issueList.mockResolvedValueOnce({ provider: "github", issues: [issue], more: true });
    render(<HostingView root="/code/api" />);
    expect(await screen.findByText("No open merge requests")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: "Issues" }));
    expect(await screen.findByText("Only the first 1 are shown")).toBeInTheDocument();

    ipc.issueList.mockRejectedValue("not logged in");
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("not logged in");
  });
});
