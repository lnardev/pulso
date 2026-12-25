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
  updatedAt: "2020-01-01T00:00:00Z",
  reviewers: [],
};
const issue: ListedIssue = { number: 38, title: "prueba", author: "ana", assignees: ["bo"], updatedAt: "" };

/** The first row under the headings. */
const findRow = async (): Promise<HTMLElement> => within(await screen.findByRole("table")).getAllByRole("row")[1];
const headings = (): (string | null)[] => screen.getAllByRole("columnheader").map((heading) => heading.textContent);

describe("HostingView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ipc.prList.mockResolvedValue({ provider: "github", requests: [request], more: false });
    ipc.issueList.mockResolvedValue({ provider: "github", issues: [issue], more: false });
  });

  it("shows each open request with its context", async () => {
    render(<HostingView root="/code/api" />);

    const row = await findRow();
    expect(within(row).getByText("Feat: readme")).toBeInTheDocument();
    expect(within(row).getByText("ana")).toBeInTheDocument();
    expect(within(row).getByText("Pending")).toBeInTheDocument();
    expect(within(row).getByText(/years ago/)).toBeInTheDocument();
    expect(ipc.issueList).not.toHaveBeenCalled();
  });

  it.each([
    [{ draft: true }, "Draft"],
    [{ conflicts: true }, "Conflicts"],
    [{ review: "approved" as const }, "Approved"],
    [{ review: "pending" as const }, "Pending review"],
    [{ checks: "passing" as const }, "Passing"],
    [{ checks: "failing" as const }, "Failing"],
  ])("says %j as %s", async (change, text) => {
    ipc.prList.mockResolvedValue({ provider: "github", requests: [{ ...request, ...change }], more: false });
    render(<HostingView root="/code/api" />);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("shows the open issues with their status", async () => {
    render(<HostingView root="/code/api" />);
    await userEvent.click(screen.getByRole("tab", { name: "Issues" }));

    const row = await findRow();
    expect(within(row).getByText("Open")).toBeInTheDocument();
  });

  it("lays each list out as a table", async () => {
    render(<HostingView root="/code/api" />);
    await findRow();
    expect(headings()).toEqual(["ID", "Title / context", "Reviewers", "Checks", "Merge", "Updated"]);

    await userEvent.click(screen.getByRole("tab", { name: "Issues" }));
    await screen.findByText("prueba");
    expect(headings()).toEqual(["ID", "Title / context", "Assignees", "Status", "Updated"]);
  });

  it("leaves the less urgent columns for a wider panel", async () => {
    render(<HostingView root="/code/api" />);
    await findRow();
    const heading = (name: string): HTMLElement => screen.getByRole("columnheader", { name });

    for (const name of ["ID", "Title / context", "Checks"]) expect(heading(name)).not.toHaveClass("hidden");
    for (const name of ["Merge", "Updated"]) expect(heading(name)).toHaveClass("hidden", "@2xl:table-cell");
    expect(heading("Reviewers")).toHaveClass("hidden", "@4xl:table-cell");
  });

  it("shows the repository and the reviewers of a request, without its branch", async () => {
    ipc.prList.mockResolvedValue({ provider: "github", requests: [{ ...request, reviewers: ["bo", "cy"] }], more: false });
    render(<HostingView root="/code/api" />);

    const row = await findRow();
    expect(within(row).getByText("api")).toBeInTheDocument();
    expect(within(row).getByText("bo, cy")).toBeInTheDocument();
    expect(within(row).queryByText("feature/readme")).not.toBeInTheDocument();
  });

  it.each(["#37", "READMÉ", "ana", "bo"])("finds a request by %s", async (query) => {
    const other = { ...request, number: 1, title: "Other", branch: "x", author: "zed" };
    ipc.prList.mockResolvedValue({ provider: "github", requests: [{ ...request, reviewers: ["bo"] }, other], more: false });
    render(<HostingView root="/code/api" />);
    await screen.findByText("Other");

    await userEvent.type(screen.getByRole("searchbox", { name: "Search" }), query);

    expect(screen.getByText("Feat: readme")).toBeInTheDocument();
    expect(screen.queryByText("Other")).not.toBeInTheDocument();
  });

  it("does not search what a row does not show", async () => {
    ipc.prList.mockResolvedValue({ provider: "github", requests: [request], more: false });
    render(<HostingView root="/code/api" />);
    await findRow();

    await userEvent.type(screen.getByRole("searchbox", { name: "Search" }), "feature/read");

    expect(screen.getByText("No pull requests match")).toBeInTheDocument();
  });

  it("says when nothing matches the search and starts it over in the other list", async () => {
    render(<HostingView root="/code/api" />);
    await findRow();

    await userEvent.type(screen.getByRole("searchbox", { name: "Search" }), "nothing");
    expect(screen.getByText("No pull requests match")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: "Issues" }));
    expect(await screen.findByText("prueba")).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Search" })).toHaveValue("");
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

  it("numbers merge requests with ! and finds them by it, while issues keep #", async () => {
    ipc.prList.mockResolvedValue({ provider: "gitlab", requests: [request], more: false });
    ipc.issueList.mockResolvedValue({ provider: "gitlab", issues: [issue], more: false });
    render(<HostingView root="/code/api" />);
    expect(await findRow()).toHaveTextContent("!37");

    await userEvent.type(screen.getByRole("searchbox", { name: "Search" }), "!37");
    expect(await findRow()).toHaveTextContent("Feat: readme");

    await userEvent.click(screen.getByRole("tab", { name: "Issues" }));
    expect(await findRow()).toHaveTextContent("#38");
  });
});
