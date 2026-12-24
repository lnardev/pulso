import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { FakeTerminal, fit, ipc, resetTerminalMocks } from "../../test/terminalMocks";
import { XtermView } from "./XtermView";

vi.mock("../../lib/tauri", async () => (await import("../../test/terminalMocks")).ipc);
vi.mock("@xterm/xterm", async () => ({ Terminal: (await import("../../test/terminalMocks")).FakeTerminal }));
vi.mock("@xterm/addon-fit", async () => ({ FitAddon: (await import("../../test/terminalMocks")).FakeFitAddon }));
vi.mock("@xterm/addon-web-links", async () => ({ WebLinksAddon: (await import("../../test/terminalMocks")).FakeAddon }));
const webgl = vi.hoisted(() => ({ live: 0 }));
vi.mock("@xterm/addon-webgl", () => ({
  WebglAddon: class {
    constructor() {
      webgl.live += 1;
    }
    onContextLoss(): void {}
    dispose(): void {
      webgl.live -= 1;
    }
  },
}));

const resize = () => act(() => fit.observers.forEach((notify) => notify()));

describe("XtermView resizing", () => {
  beforeEach(resetTerminalMocks);

  it("forwards a new size to the session", async () => {
    render(<XtermView tabId="t1" cwd={null} active />);
    await waitFor(() => expect(ipc.ptySpawn).toHaveBeenCalled());

    fit.dimensions = { cols: 120, rows: 40 };
    resize();

    expect(ipc.ptyResize).toHaveBeenLastCalledWith(expect.any(String), 120, 40);
  });

  it("never sends an empty size from a collapsed panel", async () => {
    render(<XtermView tabId="t1" cwd={null} active />);
    await waitFor(() => expect(ipc.ptySpawn).toHaveBeenCalled());
    ipc.ptyResize.mockClear();

    fit.dimensions = { cols: 0, rows: 0 };
    resize();

    expect(ipc.ptyResize).not.toHaveBeenCalled();
  });
});

describe("XtermView flow control", () => {
  beforeEach(resetTerminalMocks);

  const open = async () => {
    const view = render(<XtermView tabId="t1" cwd={null} active />);
    await waitFor(() => expect(ipc.ptySpawn).toHaveBeenCalled());
    return { view, terminal: FakeTerminal.instances[0], sessionId: ipc.ptySpawn.mock.calls[0][0] };
  };
  const receive = (length: number) => act(() => ipc.outputHandlers[0](new Uint8Array(length)));
  const process = (terminal: FakeTerminal) => act(() => terminal.pendingWrites.splice(0).forEach((done) => done()));

  it("acknowledges processed output in one go once 32 KB have gathered", async () => {
    const { terminal, sessionId } = await open();

    for (let batch = 0; batch < 100; batch += 1) receive(100);
    process(terminal);
    expect(ipc.ptyAck).not.toHaveBeenCalled();

    receive(30_000);
    expect(ipc.ptyAck).not.toHaveBeenCalled();
    process(terminal);

    expect(ipc.ptyAck.mock.calls).toEqual([[sessionId, 40_000]]);
  });

  it("starts counting again after a reconnection replays the history", async () => {
    const { terminal, sessionId } = await open();
    receive(20_000);
    process(terminal);

    act(() => ipc.historyHandlers[0](new Uint8Array(5)));
    receive(20_000);
    process(terminal);
    expect(ipc.ptyAck).not.toHaveBeenCalled();

    receive(20_000);
    process(terminal);
    expect(ipc.ptyAck.mock.calls).toEqual([[sessionId, 40_000]]);
  });

  it("writes nothing to the terminal of a closed view", async () => {
    const { view, terminal } = await open();
    view.unmount();

    receive(3);
    act(() => ipc.historyHandlers[0](new Uint8Array(3)));

    expect(terminal.written).toEqual([]);
  });

  it("starts no shell for a view closed at once", async () => {
    render(<XtermView tabId="t1" cwd="/code" active />).unmount();
    await act(async () => {});

    expect(ipc.ptySpawn).not.toHaveBeenCalled();
  });
});

describe("XtermView history of a remote session", () => {
  beforeEach(resetTerminalMocks);

  it("replaces the screen with it, without answering or acknowledging it", async () => {
    render(<XtermView tabId="t1" cwd={null} active />);
    await waitFor(() => expect(ipc.ptySpawn).toHaveBeenCalled());
    const terminal = FakeTerminal.instances[0];
    const history = new Uint8Array([27, 91, 54, 110]);

    act(() => ipc.historyHandlers[0](history));
    const [cleared, replayed] = terminal.pendingWrites;
    act(() => cleared());
    terminal.type("\x1b[1;1R");
    act(() => replayed());
    terminal.type("a");

    expect(terminal.written).toEqual(["\x1bc", history]);
    expect(ipc.ptyWrite.mock.calls).toEqual([[expect.any(String), "a"]]);
    expect(ipc.ptyAck).not.toHaveBeenCalled();
  });
});

describe("XtermView when the session fails", () => {
  beforeEach(() => {
    resetTerminalMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.getState().addTab();
  });

  const tab = () => useAppStore.getState().tabs[0];

  it("does not count a shell that never started as running", async () => {
    ipc.ptySpawn.mockRejectedValueOnce("directory does not exist: /gone");
    render(<XtermView tabId={tab().id} cwd="/gone" active />);

    expect(await screen.findByRole("alert")).toHaveTextContent("/gone");
    expect(tab().exited).toBe(true);
  });

  it("keeps a started shell as running when only the follow-up resize fails", async () => {
    ipc.ptySpawn.mockImplementationOnce(async () => {
      FakeTerminal.instances[0].cols = 100;
    });
    ipc.ptyResize.mockRejectedValueOnce("resize failed");
    render(<XtermView tabId={tab().id} cwd={null} active />);

    expect(await screen.findByRole("alert")).toHaveTextContent("resize failed");
    expect(tab().exited).toBe(false);
  });
});

describe("XtermView appearance", () => {
  beforeEach(() => {
    resetTerminalMocks();
    useAppStore.setState(useAppStore.getInitialState());
  });

  it("lets the Option key act as chosen, also after the terminal opened", async () => {
    render(<XtermView tabId="t1" cwd={null} active />);
    await waitFor(() => expect(ipc.ptySpawn).toHaveBeenCalled());
    const terminal = FakeTerminal.instances[0];

    act(() => useAppStore.getState().setPreferences({ optionKey: "alt" }));
    terminal.keyHandler(new KeyboardEvent("keydown", { code: "KeyB", altKey: true }));

    expect(terminal.options.macOptionIsMeta).toBe(true);
  });

  it("opens with the chosen font and theme", async () => {
    useAppStore.getState().setAppearance({ fontSize: 16, theme: "zinc" });
    render(<XtermView tabId="t1" cwd={null} active />);
    await waitFor(() => expect(ipc.ptySpawn).toHaveBeenCalled());

    expect(FakeTerminal.instances[0].options).toMatchObject({ fontSize: 16, theme: { background: "#18181b" } });
  });

  it("restyles a running terminal and tells the session its new size", async () => {
    render(<XtermView tabId="t1" cwd={null} active />);
    await waitFor(() => expect(ipc.ptySpawn).toHaveBeenCalled());

    fit.dimensions = { cols: 60, rows: 20 };
    act(() => useAppStore.getState().setAppearance({ fontSize: 20, theme: "light" }));

    expect(FakeTerminal.instances).toHaveLength(1);
    expect(FakeTerminal.instances[0].options).toMatchObject({ fontSize: 20, theme: { background: "#ffffff" } });
    expect(ipc.ptyResize).toHaveBeenLastCalledWith(expect.any(String), 60, 20);
  });
});

describe("XtermView graphics memory", () => {
  beforeEach(() => {
    resetTerminalMocks();
    webgl.live = 0;
  });

  it("draws with the graphics card only while it is on screen", () => {
    const view = render(<XtermView tabId="t1" cwd={null} active={false} visible={false} />);
    expect(webgl.live).toBe(0);

    view.rerender(<XtermView tabId="t1" cwd={null} active />);
    expect(webgl.live).toBe(1);

    view.rerender(<XtermView tabId="t1" cwd={null} active={false} visible={false} />);
    expect(webgl.live).toBe(0);
  });
});
