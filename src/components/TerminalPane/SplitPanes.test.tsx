import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { diffKey } from "../../lib/changes";
import { useAppStore } from "../../store/useAppStore";
import { useGitStore } from "../../store/useGitStore";
import { FakeTerminal, ipc, resetTerminalMocks } from "../../test/terminalMocks";
import { TerminalPane } from "./TerminalPane";

vi.mock("../../lib/tauri", async () => (await import("../../test/terminalMocks")).ipc);
vi.mock("@xterm/xterm", async () => ({ Terminal: (await import("../../test/terminalMocks")).FakeTerminal }));
vi.mock("@xterm/addon-fit", async () => ({ FitAddon: (await import("../../test/terminalMocks")).FakeFitAddon }));
vi.mock("@xterm/addon-web-links", async () => ({ WebLinksAddon: (await import("../../test/terminalMocks")).FakeAddon }));
vi.mock("@xterm/addon-webgl", async () => ({ WebglAddon: (await import("../../test/terminalMocks")).FakeAddon }));

// Colouring is `DiffCode`'s subject; here each line stays in one piece.
vi.mock("../../lib/highlight", async (original) => ({ ...(await original<object>()), colorDiff: () => new Promise(() => {}) }));

const markdown = vi.hoisted(() => vi.fn(() => "parsed page"));
vi.mock("react-markdown", () => ({ default: markdown }));

const spawned = (times: number) => waitFor(() => expect(ipc.ptySpawn).toHaveBeenCalledTimes(times));
const panes = () => screen.getAllByRole("group", { name: /^Pane / });
const button = (name: string) => screen.queryByRole("button", { name });

describe("TerminalPane split", () => {
  beforeEach(() => {
    resetTerminalMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.getState().addTab();
  });

  it.each(["Split pane right", "Split pane down"])("%s from the pane menu, without restarting the first shell", async (entry) => {
    const user = userEvent.setup();
    render(<TerminalPane />);
    await spawned(1);
    expect(button("Maximize pane")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Pane actions" }));
    await user.click(screen.getByRole("menuitem", { name: new RegExp(entry) }));

    await spawned(2);
    expect(ipc.ptyKill).not.toHaveBeenCalled();
    expect(panes()).toHaveLength(2);
    expect(within(panes()[0]).getByRole("tab")).toHaveTextContent("Terminal 1");
    expect(within(panes()[1]).getByRole("tab")).toHaveTextContent("Terminal 2");
  });

  it("splits to the right from the button beside the new terminal one, the pane it is on", async () => {
    const user = userEvent.setup();
    render(<TerminalPane />);
    await spawned(1);

    await user.click(screen.getByRole("button", { name: "Split terminal" }));
    await spawned(2);
    await user.click(within(panes()[0]).getByRole("button", { name: "Split terminal" }));
    await spawned(3);

    expect(ipc.ptyKill).not.toHaveBeenCalled();
    // The third one came out of the first pane, so it sits between the other two.
    expect(panes().map((pane) => within(pane).getByRole("tab").textContent)).toEqual(["Terminal 1", "Terminal 3", "Terminal 2"]);
  });

  it("opens the pane menu leftwards, so it does not cover the panel beside it", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(220);
    render(<TerminalPane />);
    const actions = screen.getByRole("button", { name: "Pane actions" });
    vi.spyOn(actions, "getBoundingClientRect").mockReturnValue({ right: 600, bottom: 36 } as DOMRect);

    await userEvent.click(actions);

    expect(screen.getByRole("menu")).toHaveStyle({ left: "380px", top: "36px" });
    vi.restoreAllMocks();
  });

  it("maximizes a pane and restores it, keeping every shell", async () => {
    const user = userEvent.setup();
    render(<TerminalPane />);
    act(() => useAppStore.getState().splitPane("right"));
    await spawned(2);

    await user.click(within(panes()[1]).getByRole("button", { name: "Maximize pane" }));
    expect(panes()).toHaveLength(1);
    expect(screen.getByRole("tab")).toHaveTextContent("Terminal 2");

    await user.click(screen.getByRole("button", { name: "Restore pane" }));
    expect(panes()).toHaveLength(2);
    expect(ipc.ptyKill).not.toHaveBeenCalled();
    expect(ipc.ptySpawn).toHaveBeenCalledTimes(2);
  });

  // jsdom is not a Mac, so these are the Linux keys.
  it.each([
    ["right", { shiftKey: true }, "vertical"],
    ["down", { altKey: true }, "horizontal"],
  ])("splits to the %s with the keys", async (_direction, modifiers, orientation) => {
    render(<TerminalPane />);
    await spawned(1);

    fireEvent.keyDown(window, { key: "|", code: "Backslash", ctrlKey: true, ...modifiers });

    await spawned(2);
    expect(screen.getByRole("separator")).toHaveAttribute("aria-orientation", orientation);
  });

  it("leaves Ctrl+\\ to the terminal, which stops its program with it", async () => {
    render(<TerminalPane />);
    await spawned(1);

    fireEvent.keyDown(window, { key: "\\", code: "Backslash", ctrlKey: true });

    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  });

  it("does not parse an open preview again when the disk changes or a border moves", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
    render(<TerminalPane />);
    act(() => useAppStore.getState().splitPane("right"));
    act(() => useAppStore.getState().openFile("/code/api/README.md"));
    expect(await screen.findByText("parsed page")).toBeInTheDocument();
    markdown.mockClear();

    act(() => useAppStore.getState().diskChanged());
    fireEvent.keyDown(screen.getAllByRole("separator")[0], { key: "ArrowLeft" });

    expect(markdown).not.toHaveBeenCalled();
  });

  it("shows a diff beside the terminal, without restarting its shell", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
    ipc.gitStatus.mockResolvedValue({
      branch: "main",
      upstream: null,
      ahead: 0,
      behind: 0,
      prefix: "",
      files: [{ path: "a.ts", oldPath: null, kind: "modified", staged: null, unstaged: { added: 1, removed: 0 } }],
    });
    await useGitStore.getState().refresh("/code/api");
    render(<TerminalPane />);
    await spawned(2);

    act(() => useAppStore.getState().openFile(diffKey("a.ts", "all")));

    expect(await screen.findByText("fresh")).toBeInTheDocument();
    expect(panes()).toHaveLength(2);
    expect(within(panes()[0]).getByRole("tab", { name: "Terminal 1" })).toHaveAttribute("aria-selected", "true");
    expect(ipc.ptyKill).not.toHaveBeenCalled();
    expect(ipc.ptySpawn).toHaveBeenCalledTimes(2);
    expect(ipc.gitDiffHead).toHaveBeenCalledWith("/code/api", "a.ts");
  });

  it("keeps the keyboard where it is when a pane's bar is pressed", async () => {
    render(<TerminalPane />);
    act(() => useAppStore.getState().splitPane("right"));
    const [first] = panes();

    // `false` is a press whose default, moving the focus, was cancelled.
    expect(fireEvent.mouseDown(within(first).getByRole("tab"))).toBe(false);
    expect(fireEvent.mouseDown(within(first).getByRole("button", { name: "Maximize pane" }))).toBe(false);
    expect(fireEvent.mouseDown(within(first).getByRole("tablist"))).toBe(false);
  });

  it("leaves the press to the field where a tab is being renamed", async () => {
    render(<TerminalPane />);
    await userEvent.pointer({ keys: "[MouseRight]", target: screen.getByRole("tab") });
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));

    expect(fireEvent.mouseDown(screen.getByRole("textbox", { name: "Tab name" }))).toBe(true);
  });

  it("takes the keyboard from the terminal when a file is opened beside it", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
    render(<TerminalPane />);
    // The Home terminal and the workspace one, which is the second.
    await spawned(2);
    const blur = FakeTerminal.instances[1].blur;
    blur.mockClear();

    act(() => useAppStore.getState().openFile("/code/api/a.ts"));

    expect(blur).toHaveBeenCalled();
  });

  it("moves the border with the arrows", async () => {
    render(<TerminalPane />);
    act(() => useAppStore.getState().splitPane("right"));
    const border = screen.getByRole("separator");

    fireEvent.keyDown(border, { key: "ArrowLeft" });

    expect(border).toHaveAttribute("aria-valuenow", "48");
  });
});

describe("TerminalPane with several folders", () => {
  const ACTIONS = ["Open Claude with all folders", "Open Codex with all folders", "Open Gemini with all folders", "Tell the agent about the folders"];
  const pick = async (entry: string) => {
    await userEvent.click(screen.getByRole("button", { name: "Pane actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: entry }));
  };

  beforeEach(() => {
    resetTerminalMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
  });

  const withWeb = () => useAppStore.getState().addFolder(useAppStore.getState().workspaces[0].id, "/code/web");

  it("offers nothing about folders to a workspace with one", async () => {
    render(<TerminalPane />);
    await userEvent.click(screen.getByRole("button", { name: "Pane actions" }));

    for (const name of ACTIONS) expect(screen.queryByRole("menuitem", { name })).not.toBeInTheDocument();
  });

  it("opens a new terminal that runs the agent with the folders, once", async () => {
    withWeb();
    const view = render(<TerminalPane />);
    await spawned(1);

    await pick("Open Claude with all folders");

    await spawned(2);
    await waitFor(() => expect(ipc.ptyWrite).toHaveBeenCalledWith(useAppStore.getState().tabs[1].sessionId, "claude --add-dir '/code/web'\r"));
    view.unmount();
    render(<TerminalPane />);
    await spawned(4);
    expect(ipc.ptyWrite).toHaveBeenCalledTimes(1);
  });

  it("types the folders into the running terminal without pressing Enter", async () => {
    withWeb();
    render(<TerminalPane />);
    await spawned(1);

    await pick("Tell the agent about the folders");

    expect(ipc.ptyWrite).toHaveBeenCalledExactlyOnceWith(useAppStore.getState().tabs[0].sessionId, "This workspace spans several folders, work across all of them: '/code/api' '/code/web' ");
  });

  it("says why when there is no terminal to tell", async () => {
    withWeb();
    render(<TerminalPane />);
    await spawned(1);
    act(() => useAppStore.getState().markExited(useAppStore.getState().tabs[0].id));

    await pick("Tell the agent about the folders");

    expect(useAppStore.getState().notice).toBe("There is no terminal running to send it to. Open one first.");
  });

  it("types no command for a folder whose name the terminal would read as keys", async () => {
    useAppStore.getState().addFolder(useAppStore.getState().workspaces[0].id, "/code/a\nb");
    render(<TerminalPane />);
    await spawned(1);

    await pick("Open Claude with all folders");

    expect(useAppStore.getState().tabs).toHaveLength(1);
    expect(useAppStore.getState().notice).toBe("A folder name has characters that cannot be typed into a terminal.");
  });

  it("offers only the note on Windows, whose shells quote differently", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Windows");
    withWeb();
    render(<TerminalPane />);
    await userEvent.click(screen.getByRole("button", { name: "Pane actions" }));

    expect(screen.queryByRole("menuitem", { name: ACTIONS[0] })).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: ACTIONS[3] })).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it("has the Git button follow the chosen repository", async () => {
    withWeb();
    render(<TerminalPane />);
    await spawned(1);

    act(() => useAppStore.getState().selectRepo(useAppStore.getState().workspaces[0].id, "/code/web"));

    await waitFor(() => expect(ipc.gitStatus).toHaveBeenLastCalledWith("/code/web"));
  });

  it("names the repository beside the Git button, so a commit is not made in the wrong one", async () => {
    ipc.gitStatus.mockResolvedValue({ branch: "main", upstream: null, ahead: 0, behind: 0, prefix: "", files: [] });
    withWeb();
    render(<TerminalPane />);

    expect(await screen.findByTitle("Git acts on /code/api")).toHaveTextContent("api");
  });
});
