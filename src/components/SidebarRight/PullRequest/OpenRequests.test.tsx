import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ListedRequest, PrList } from "../../../lib/tauri";
import { OpenRequests } from "./OpenRequests";

const ipc = vi.hoisted(() => ({
  prList: vi.fn<() => Promise<PrList>>(),
  prOpenPage: vi.fn(async () => {}),
}));
vi.mock("../../../lib/tauri", () => ipc);

const row: ListedRequest = { number: 9, title: "feat: list", branch: "feature/list", draft: false, checks: null, conflicts: false, review: null };
const listed = (requests: ListedRequest[], more = false): PrList => ({ provider: "github", requests, more });

describe("OpenRequests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ipc.prList.mockResolvedValue(listed([row]));
  });

  it("shows each open request with its number, title and branch", async () => {
    render(<OpenRequests root="/code/api" version={0} />);

    expect(await screen.findByRole("button", { name: /#9 feat: list/ })).toHaveTextContent("feature/list");
    expect(screen.getByRole("heading", { name: "Open pull requests" })).toBeInTheDocument();
    expect(ipc.prList).toHaveBeenCalledWith("/code/api");
  });

  it.each([
    [{ draft: true }, "Draft"],
    [{ checks: "passing" as const }, "Checks passing"],
    [{ checks: "failing" as const }, "Checks failing"],
    [{ checks: "pending" as const }, "Checks running"],
    [{ conflicts: true }, "Conflicts"],
    [{ review: "approved" as const }, "Approved"],
    [{ review: "changesRequested" as const }, "Changes requested"],
    [{ review: "required" as const }, "Review required"],
  ])("says %j as %s", async (change, text) => {
    ipc.prList.mockResolvedValue(listed([{ ...row, ...change }]));
    render(<OpenRequests root="/code/api" version={0} />);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("opens the page of the chosen one by its number", async () => {
    render(<OpenRequests root="/code/api" version={0} />);
    await userEvent.click(await screen.findByRole("button", { name: /#9/ }));
    expect(ipc.prOpenPage).toHaveBeenCalledWith("/code/api", 9);
  });

  it("says when there are none, in the words of the service", async () => {
    ipc.prList.mockResolvedValue({ provider: "gitlab", requests: [], more: false });
    render(<OpenRequests root="/code/api" version={0} />);
    expect(await screen.findByText("No open merge requests")).toBeInTheDocument();
  });

  it("says when not all of them are shown", async () => {
    ipc.prList.mockResolvedValue(listed([row], true));
    render(<OpenRequests root="/code/api" version={0} />);
    expect(await screen.findByText("Only the first 1 are shown")).toBeInTheDocument();
  });

  it("says why they could not be listed", async () => {
    ipc.prList.mockRejectedValue("not logged in");
    render(<OpenRequests root="/code/api" version={0} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("not logged in");
  });

  it("reads them again only when asked to", async () => {
    const { rerender } = render(<OpenRequests root="/code/api" version={0} />);
    await screen.findByText("feat: list");

    rerender(<OpenRequests root="/code/api" version={0} />);
    expect(ipc.prList).toHaveBeenCalledTimes(1);
    rerender(<OpenRequests root="/code/api" version={1} />);
    await vi.waitFor(() => expect(ipc.prList).toHaveBeenCalledTimes(2));
  });
});
