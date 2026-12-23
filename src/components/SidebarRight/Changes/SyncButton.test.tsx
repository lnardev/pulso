import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GitStatus } from "../../../lib/tauri";
import { useGitStore } from "../../../store/useGitStore";
import { SyncButton } from "./SyncButton";

const ipc = vi.hoisted(() => ({
  gitStatus: vi.fn(),
  gitFetch: vi.fn(async () => ""),
  gitPull: vi.fn(async () => ""),
  gitPush: vi.fn(async () => ""),
  gitLastFetched: vi.fn(),
}));
vi.mock("../../../lib/tauri", () => ipc);

const status = (upstream: string | null, ahead: number, behind: number): GitStatus => ({ branch: "x", upstream, ahead, behind, prefix: "", files: [] });
const show = (current: GitStatus) => {
  ipc.gitStatus.mockResolvedValue(current);
  return render(<SyncButton root="/code/api" status={current} />);
};

describe("SyncButton", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useGitStore.setState(useGitStore.getInitialState());
    useGitStore.setState({ cwd: "/code/api" });
    ipc.gitLastFetched.mockResolvedValue(Date.now() / 1000 - 600);
  });

  it("fetches when there is nothing to pull or push, and says when it last did", async () => {
    show(status("origin/x", 0, 0));

    const button = await screen.findByRole("button", { name: /Fetch origin/ });
    expect(await screen.findByText("Last fetched 10 minutes ago")).toBeInTheDocument();
    await userEvent.click(button);

    expect(ipc.gitFetch).toHaveBeenCalledWith("/code/api");
  });

  it("says when it has never fetched", async () => {
    ipc.gitLastFetched.mockResolvedValue(null);
    show(status("origin/x", 0, 0));

    expect(await screen.findByText("Never fetched")).toBeInTheDocument();
  });

  it("pulls what is behind, and says how much", async () => {
    show(status("origin/x", 2, 3));

    await userEvent.click(await screen.findByRole("button", { name: /Pull origin/ }));

    expect(screen.getByText("3 commits behind")).toBeInTheDocument();
    expect(ipc.gitPull).toHaveBeenCalledWith("/code/api");
  });

  it("pushes what is ahead", async () => {
    show(status("origin/x", 1, 0));

    await userEvent.click(await screen.findByRole("button", { name: /Push origin/ }));

    expect(screen.getByText("1 commit ahead")).toBeInTheDocument();
    expect(ipc.gitPush).toHaveBeenCalledWith("/code/api");
  });

  it("publishes a branch that follows nothing", async () => {
    show(status(null, 0, 0));

    await userEvent.click(await screen.findByRole("button", { name: /Publish branch/ }));

    expect(ipc.gitPush).toHaveBeenCalledWith("/code/api");
  });

  it("reads when it last fetched again after fetching, and keeps the failure of a bad fetch", async () => {
    show(status("origin/x", 0, 0));
    await screen.findByText("Last fetched 10 minutes ago");
    ipc.gitLastFetched.mockResolvedValue(Date.now() / 1000);

    await userEvent.click(screen.getByRole("button", { name: /Fetch origin/ }));
    expect(await screen.findByText("Last fetched just now")).toBeInTheDocument();

    ipc.gitFetch.mockRejectedValueOnce("could not resolve host");
    await userEvent.click(screen.getByRole("button", { name: /Fetch origin/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("could not resolve host");
  });
});
