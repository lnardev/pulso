import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useGitStore } from "../../../store/useGitStore";
import { LeftChanges } from "./LeftChanges";

const ipc = vi.hoisted(() => ({ gitStashed: vi.fn(async () => 1), gitRestoreStash: vi.fn(), gitStatus: vi.fn(async () => null) }));
vi.mock("../../../lib/tauri", () => ipc);

describe("LeftChanges", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useGitStore.setState(useGitStore.getInitialState());
  });

  it.each([
    ["its folder is still the one shown", "/code/api", 1],
    ["another repository was chosen meanwhile", "/code/web", 0],
  ])("reads git again after restoring only when %s", async (_case, shown, reads) => {
    let finish = (): void => {};
    ipc.gitRestoreStash.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    useGitStore.setState({ cwd: "/code/api" });
    render(<LeftChanges root="/code/api" branch="main" />);
    await userEvent.click(await screen.findByRole("button", { name: "Restore" }));

    act(() => useGitStore.setState({ cwd: shown }));
    await act(async () => finish());

    expect(ipc.gitStatus).toHaveBeenCalledTimes(reads);
  });
});
