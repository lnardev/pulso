import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useGitStore } from "../../../store/useGitStore";
import { BranchPicker } from "./BranchPicker";

const ipc = vi.hoisted(() => ({ gitBranches: vi.fn(), gitCheckoutBranch: vi.fn(), gitStatus: vi.fn(async () => null) }));
vi.mock("../../../lib/tauri", () => ipc);

const names = () => screen.queryAllByRole("option").map((option) => option.textContent);
const search = () => screen.getByRole("textbox", { name: "Search branches" });

async function open(): Promise<void> {
  render(<BranchPicker root="/code/api" current="main" />);
  await userEvent.click(screen.getByRole("button", { name: "Branch main" }));
  await screen.findByRole("option", { name: "main" });
}

describe("BranchPicker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useGitStore.setState(useGitStore.getInitialState());
    ipc.gitBranches.mockResolvedValue({ current: "main", local: ["feature/x", "main"], remote: ["origin/main", "origin/topic"] });
    ipc.gitCheckoutBranch.mockResolvedValue(undefined);
  });

  it("lists every branch, the current one first, and filters while typing", async () => {
    await open();
    expect(names()).toEqual(["main", "feature/x", "origin/main", "origin/topic"]);
    expect(screen.getByRole("option", { name: "main" })).toHaveAttribute("aria-selected", "true");

    await userEvent.type(search(), "FEAT");
    expect(names()).toEqual(["feature/x"]);
  });

  it("ticks the current branch only, and gives every branch an icon", async () => {
    await open();
    const ticked = screen.getAllByRole("option").filter((option) => option.querySelector(".lucide-check"));

    expect(ticked.map((option) => option.textContent)).toEqual(["main"]);
    for (const option of screen.getAllByRole("option")) expect(option.querySelector(".lucide-git-branch")).not.toBeNull();
  });

  it("switches to the chosen branch and closes", async () => {
    await open();
    await userEvent.click(screen.getByRole("option", { name: "origin/topic" }));

    expect(ipc.gitCheckoutBranch).toHaveBeenCalledWith("/code/api", "origin/topic", false);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("only closes when the current branch is chosen", async () => {
    await open();
    await userEvent.click(screen.getByRole("option", { name: "main" }));

    expect(ipc.gitCheckoutBranch).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("offers to create a branch that does not exist yet", async () => {
    await open();
    await userEvent.type(search(), "feature/y");
    await userEvent.click(screen.getByRole("button", { name: "Create branch feature/y" }));

    expect(ipc.gitCheckoutBranch).toHaveBeenCalledWith("/code/api", "feature/y", true);
  });

  it.each(["feature/x", "topic", "origin/topic"])("does not offer to create %s, which exists", async (name) => {
    await open();
    await userEvent.type(search(), name);
    expect(screen.queryByRole("button", { name: /Create branch/ })).not.toBeInTheDocument();
  });

  it("stays open with the reason when the switch is refused", async () => {
    ipc.gitCheckoutBranch.mockRejectedValue("error: your local changes would be overwritten");
    await open();
    await userEvent.click(screen.getByRole("option", { name: "feature/x" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("would be overwritten");
    expect(screen.getByRole("button", { name: "Branch main" })).toBeInTheDocument();
    expect(search()).toBeInTheDocument();
  });

  it("says why the branches cannot be listed", async () => {
    ipc.gitBranches.mockRejectedValue("cannot run git");
    render(<BranchPicker root="/code/api" current="main" />);
    await userEvent.click(screen.getByRole("button", { name: "Branch main" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("cannot run git");
  });

  it.each([
    ["Escape", () => userEvent.keyboard("{Escape}")],
    ["a click outside", () => userEvent.click(document.body)],
  ])("closes on %s", async (_case, dismiss) => {
    await open();
    await dismiss();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("does not allow a second switch after closing, and shows the late failure", async () => {
    let fail = (_reason: string) => {};
    ipc.gitCheckoutBranch.mockImplementation(() => new Promise<void>((_resolve, reject) => (fail = reject)));
    await open();
    await userEvent.click(screen.getByRole("option", { name: "feature/x" }));
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Branch main" }));
    expect(await screen.findByRole("option", { name: "origin/topic" })).toBeDisabled();
    await userEvent.click(document.body);

    act(() => fail("error: would be overwritten"));

    expect(await screen.findByRole("alert")).toHaveTextContent("would be overwritten");
  });

  it("forgets a failure once the picker is closed", async () => {
    ipc.gitCheckoutBranch.mockRejectedValue("refused");
    await open();
    await userEvent.click(screen.getByRole("option", { name: "feature/x" }));
    await screen.findByRole("alert");

    await userEvent.click(document.body);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Branch main" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
