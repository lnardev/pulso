import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { FakeTerminal, ipc, resetTerminalMocks } from "../../test/terminalMocks";
import { TerminalPane } from "./TerminalPane";

vi.mock("../../lib/tauri", async () => (await import("../../test/terminalMocks")).ipc);
vi.mock("@xterm/xterm", async () => ({ Terminal: (await import("../../test/terminalMocks")).FakeTerminal }));
vi.mock("@xterm/addon-fit", async () => ({ FitAddon: (await import("../../test/terminalMocks")).FakeFitAddon }));
vi.mock("@xterm/addon-web-links", async () => ({ WebLinksAddon: (await import("../../test/terminalMocks")).FakeAddon }));
vi.mock("@xterm/addon-webgl", async () => ({ WebglAddon: (await import("../../test/terminalMocks")).FakeAddon }));

const spawned = () => waitFor(() => expect(ipc.ptySpawn).toHaveBeenCalledTimes(1));

describe("TerminalPane", () => {
  beforeEach(() => {
    resetTerminalMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.getState().addTab();
  });

  it("starts a shell in the home directory", async () => {
    render(<TerminalPane />);
    await spawned();
    expect(ipc.ptySpawn).toHaveBeenCalledWith(expect.any(String), "/home/user", 80, 24, null);
    const [sessionId] = ipc.onPtyOutput.mock.calls[0];
    expect(useAppStore.getState().tabs[0].sessionId).toBe(sessionId);
  });

  it("kills the session and unsubscribes when the last tab closes, then offers a new one", async () => {
    const user = userEvent.setup();
    render(<TerminalPane />);
    await spawned();

    await user.click(screen.getByRole("button", { name: "Close Terminal 1" }));

    expect(ipc.ptyKill).toHaveBeenCalledWith(ipc.onPtyOutput.mock.calls[0].at(0));
    expect(ipc.unlisten).toHaveBeenCalledTimes(4);
    expect(useAppStore.getState().activeTabId).toBeNull();

    await user.click(screen.getByRole("button", { name: "New terminal" }));
    expect(screen.getByRole("tab")).toHaveTextContent("Terminal 1");
  });

  it.each(["~/Projects/pulso", "vim plan.md"])("keeps the terminal's own name when the shell sends the title %s", async (title) => {
    render(<TerminalPane />);
    await spawned();
    act(() => FakeTerminal.instances[0].titleHandler(title));
    expect(screen.getByRole("heading")).toHaveTextContent("Terminal 1");
    expect(screen.getByRole("tab")).toHaveTextContent("Terminal 1");
    expect(screen.queryByRole("button", { name: /^Open in/ })).not.toBeInTheDocument();
  });

  it("marks the tab when its shell exits", async () => {
    render(<TerminalPane />);
    await spawned();
    act(() => ipc.exitHandlers[0]());
    expect(screen.getByRole("img", { name: "Process exited" })).toBeInTheDocument();
  });

  it("reports a spawn failure inside the tab", async () => {
    ipc.ptySpawn.mockRejectedValueOnce("directory does not exist: /home/user");
    render(<TerminalPane />);
    expect(await screen.findByRole("alert")).toHaveTextContent("directory does not exist: /home/user");
    expect(screen.getByRole("tab")).toBeInTheDocument();
  });
});

describe("TerminalPane with workspaces", () => {
  beforeEach(() => {
    resetTerminalMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
  });

  it("starts the shell in the workspace folder and names it in the header", async () => {
    render(<TerminalPane />);
    await spawned();
    expect(ipc.ptySpawn).toHaveBeenCalledWith(expect.any(String), "/code/api", 80, 24, null);
    expect(screen.getByRole("banner")).toHaveTextContent("Terminal 1");
    expect(screen.getByRole("button", { name: "Open in VS Code" })).toBeInTheDocument();
  });

  it("keeps sessions alive when another workspace is selected, showing only its tabs", async () => {
    render(<TerminalPane />);
    await spawned();

    act(() => useAppStore.getState().addWorkspace("/code/web"));

    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.getByText("No open terminals")).toBeInTheDocument();
    expect(ipc.ptyKill).not.toHaveBeenCalled();
    expect(ipc.ptySpawn).toHaveBeenCalledTimes(1);
  });

  it("shows the chosen file beside the terminal, whose session stays", async () => {
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().addTab();
    render(<TerminalPane />);
    await spawned();

    act(() => useAppStore.getState().openFile("/code/api/a.ts"));

    expect(await screen.findByText("1 line")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Terminal 1" })).toHaveAttribute("aria-selected", "true");
    act(() => useAppStore.getState().closeTab(useAppStore.getState().tabs[0].id));
    expect(screen.queryByText("No open terminals")).not.toBeInTheDocument();
  });

  it("names the terminal on view in the header while a file in another pane has the focus", async () => {
    render(<TerminalPane />);
    await spawned();

    act(() => {
      const state = useAppStore.getState();
      state.splitPane("right");
      state.openFile("/code/api/a.ts");
      state.closeTab(useAppStore.getState().tabs[1].id);
    });

    expect(await screen.findByText("1 line")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Terminal 1");
  });
});
