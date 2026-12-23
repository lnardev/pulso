import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../lib/tauri";
import { useGitStore } from "../../store/useGitStore";
import { GitButton } from "./GitButton";

const ipc = vi.hoisted(() => ({
  gitBranches: vi.fn(),
  gitMergeLocally: vi.fn(),
  gitPull: vi.fn(),
  gitPullAndPush: vi.fn(),
  gitPush: vi.fn(),
  gitStatus: vi.fn(),
  gitUpdateFromMain: vi.fn(),
}));
vi.mock("../../lib/tauri", () => ipc);

const workspace: Workspace = { id: "w1", name: "api", path: "/code/api", archived: false };
const merge = () => screen.getByRole("button", { name: "Merge" });

async function open(): Promise<void> {
  await act(async () => {
    render(<GitButton workspace={workspace} />);
  });
  await userEvent.click(screen.getByRole("button", { name: "Git actions" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Merge locally…" }));
}

describe("MergeDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useGitStore.setState(useGitStore.getInitialState());
    ipc.gitStatus.mockResolvedValue({ branch: "main", upstream: null, ahead: 0, behind: 0, prefix: "", files: [] });
    ipc.gitBranches.mockResolvedValue({ current: "main", local: ["feature/x", "main"], remote: ["origin/main"] });
    ipc.gitMergeLocally.mockResolvedValue("Already up to date.");
  });

  it("merges the chosen branch, never the current one", async () => {
    await open();
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Choose a branch", "feature/x", "origin/main"]);
    expect(merge()).toBeDisabled();

    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Branch to merge into main" }), "feature/x");
    await userEvent.click(merge());

    expect(ipc.gitMergeLocally).toHaveBeenCalledWith("/code/api", "feature/x");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Already up to date.");
  });

  it("says why the branches cannot be listed", async () => {
    ipc.gitBranches.mockRejectedValue("broken repository");

    await open();

    expect(screen.getByRole("alert")).toHaveTextContent("broken repository");
  });
});
