import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../../store/useAppStore";
import { AddProjectDialog } from "./AddProjectDialog";

const ipc = vi.hoisted(() => ({
  projectFolders: vi.fn(),
  projectCreate: vi.fn(),
  projectClone: vi.fn(),
  pickDirectory: vi.fn<() => Promise<string | null>>(),
}));
vi.mock("../../../lib/tauri", () => ipc);

const folder = (name: string) => ({ name, path: `/home/me/code/${name}`, label: `~/code/${name}` });
const onClose = vi.fn();
const state = () => useAppStore.getState();
const opened = () => state().workspaces.map((workspace) => workspace.path);
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const tab = (name: string) => screen.getByRole("tab", { name });
const field = (name: string) => screen.getByRole("textbox", { name });
const option = (name: RegExp) => screen.findByRole("option", { name });

describe("AddProjectDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    ipc.projectFolders.mockResolvedValue([folder("api"), folder("web")]);
  });

  it("starts on Existing, with the first folder ready to open in a terminal", async () => {
    render(<AddProjectDialog onClose={onClose} />);

    expect(tab("Existing")).toHaveAttribute("aria-selected", "true");
    expect(field("Search folders or enter a path")).toHaveFocus();
    expect(await option(/api.*~\/code\/api/)).toHaveAttribute("aria-selected", "true");

    await userEvent.click(button("Open project"));

    expect(opened()).toEqual(["/home/me/code/api"]);
    expect(state().tabs).toHaveLength(1);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("moves with the arrows and opens with Enter", async () => {
    render(<AddProjectDialog onClose={onClose} />);
    await option(/web/);

    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(await option(/web/)).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Enter}");

    expect(opened()).toEqual(["/home/me/code/web"]);
  });

  it("searches near the projects already added", async () => {
    state().addWorkspace("/work/one");
    state().addWorkspace("/work/two");
    render(<AddProjectDialog onClose={onClose} />);

    await userEvent.type(field("Search folders or enter a path"), "we");

    expect(ipc.projectFolders).toHaveBeenLastCalledWith("we", ["/work"]);
  });

  it("cannot open anything when no folder matches", async () => {
    ipc.projectFolders.mockResolvedValue([]);
    render(<AddProjectDialog onClose={onClose} />);

    expect(await screen.findByText("No folders found")).toBeInTheDocument();
    expect(button("Open project")).toBeDisabled();
  });

  it("opens the folder picked with Browse", async () => {
    ipc.pickDirectory.mockResolvedValue("/elsewhere/app");
    render(<AddProjectDialog onClose={onClose} />);

    await userEvent.click(button("Browse"));

    expect(opened()).toEqual(["/elsewhere/app"]);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("switches tabs with the shortcuts and closes with Escape or the cross", async () => {
    render(<AddProjectDialog onClose={onClose} />);

    await userEvent.keyboard("{Meta>}2{/Meta}");
    expect(tab("Clone")).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Control>}3{/Control}");
    expect(tab("New folder")).toHaveAttribute("aria-selected", "true");

    await userEvent.keyboard("{Escape}");
    await userEvent.click(button("Close"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("clones next to the last project and opens the result", async () => {
    state().addWorkspace("/work/one");
    let finish = (_path: string) => {};
    ipc.projectClone.mockImplementation(() => new Promise<string>((resolve) => (finish = resolve)));
    render(<AddProjectDialog onClose={onClose} />);
    await userEvent.click(tab("Clone"));
    expect(button("Clone project")).toBeDisabled();

    await userEvent.type(field("Repository URL"), "https://host/o/repo.git{Enter}");

    expect(ipc.projectClone).toHaveBeenCalledWith("https://host/o/repo.git", "/work");
    expect(button("Cloning…")).toBeDisabled();
    await act(async () => finish("/work/repo"));
    expect(opened()).toContain("/work/repo");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("says why a clone failed", async () => {
    ipc.projectClone.mockRejectedValue("fatal: repository not found");
    render(<AddProjectDialog onClose={onClose} />);
    await userEvent.click(tab("Clone"));

    await userEvent.type(field("Repository URL"), "https://host/x{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent("repository not found");
    expect(button("Clone project")).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("reports a clone that fails after the window was closed", async () => {
    let fail = (_reason: string) => {};
    ipc.projectClone.mockImplementation(() => new Promise<string>((_resolve, reject) => (fail = reject)));
    const { unmount } = render(<AddProjectDialog onClose={onClose} />);
    await userEvent.click(tab("Clone"));
    await userEvent.type(field("Repository URL"), "https://host/x{Enter}");
    unmount();

    await act(async () => fail("timed out after 600 s"));

    expect(state().notice).toContain("timed out");
  });

  it("creates a folder in the chosen place and opens it", async () => {
    ipc.pickDirectory.mockResolvedValue("/picked");
    ipc.projectCreate.mockResolvedValue("/picked/app");
    render(<AddProjectDialog onClose={onClose} />);
    await userEvent.click(tab("New folder"));
    expect(field("Location")).toHaveValue("~");

    await userEvent.click(button("Browse"));
    await userEvent.type(field("Folder name"), "app");
    await userEvent.click(button("Create project"));

    expect(ipc.projectCreate).toHaveBeenCalledWith("/picked", "app");
    expect(opened()).toEqual(["/picked/app"]);
  });

  it("says why the folders cannot be listed", async () => {
    ipc.projectFolders.mockRejectedValue("HOME is not set");
    render(<AddProjectDialog onClose={onClose} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("HOME is not set");
  });

  it("stays open when Browse is cancelled, and says why the folder dialog failed", async () => {
    ipc.pickDirectory.mockResolvedValueOnce(null).mockRejectedValueOnce("dialog unavailable");
    render(<AddProjectDialog onClose={onClose} />);

    await userEvent.click(button("Browse"));
    expect(onClose).not.toHaveBeenCalled();
    expect(opened()).toEqual([]);

    await userEvent.click(button("Browse"));
    expect(await screen.findByRole("alert")).toHaveTextContent("dialog unavailable");
  });

  it("keeps a running clone across tabs, blocks a second one and closes when it ends", async () => {
    let finish = (_path: string) => {};
    ipc.projectClone.mockImplementation(() => new Promise<string>((resolve) => (finish = resolve)));
    render(<AddProjectDialog onClose={onClose} />);
    await userEvent.click(tab("Clone"));
    await userEvent.type(field("Repository URL"), "https://host/o/repo{Enter}");

    await userEvent.click(tab("Existing"));
    await option(/api/);
    expect(button("Open project")).toBeDisabled();
    expect(button("Browse")).toBeDisabled();
    await userEvent.dblClick(await option(/web/));
    await userEvent.click(tab("Clone"));
    expect(button("Cloning…")).toBeDisabled();
    await userEvent.click(tab("New folder"));

    await act(async () => finish("/work/repo"));

    expect(opened()).toEqual(["/work/repo"]);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("forgets an error when the tab changes", async () => {
    ipc.projectClone.mockRejectedValue("refused");
    render(<AddProjectDialog onClose={onClose} />);
    await userEvent.click(tab("Clone"));
    await userEvent.type(field("Repository URL"), "https://host/x{Enter}");
    await screen.findByRole("alert");

    await userEvent.click(tab("New folder"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the keyboard in the search after a folder is clicked", async () => {
    render(<AddProjectDialog onClose={onClose} />);
    await userEvent.click(await option(/web/));

    expect(field("Search folders or enter a path")).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}{ArrowDown}{Enter}");

    expect(opened()).toEqual(["/home/me/code/web"]);
  });
});
