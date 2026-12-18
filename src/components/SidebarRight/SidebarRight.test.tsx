import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { SidebarRight } from "./SidebarRight";

const ipc = vi.hoisted(() => ({
  fsReadDir: vi.fn(async (path: string) => [{ name: "README.md", path: `${path}/README.md`, isDir: false }]),
  gitStatus: vi.fn(async () => null),
}));
vi.mock("../../lib/tauri", () => ipc);

describe("SidebarRight", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
  });

  it("asks for a workspace when none is active", () => {
    render(<SidebarRight />);
    expect(screen.getByText("Open a workspace to browse files")).toBeInTheDocument();
    expect(ipc.fsReadDir).not.toHaveBeenCalled();
  });

  it("shows the files of the active workspace under the Files tab", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    render(<SidebarRight />);

    expect(screen.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("button", { name: "README.md" })).toBeInTheDocument();
    expect(ipc.fsReadDir).toHaveBeenCalledWith("/code/api");
    expect(ipc.gitStatus).not.toHaveBeenCalled();
  });

  it("reads the repository when Changes is opened, keeping the files as they were", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    render(<SidebarRight />);
    await screen.findByRole("button", { name: "README.md" });

    await userEvent.click(screen.getByRole("tab", { name: "Changes" }));

    expect(await screen.findByText("Not a git repository")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Changes" })).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(screen.getByRole("button", { name: "README.md" })).toBeVisible();
    expect(ipc.fsReadDir).toHaveBeenCalledTimes(1);
  });
});
