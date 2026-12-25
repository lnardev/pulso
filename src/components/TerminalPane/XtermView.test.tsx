import type { ILinkHandler } from "@xterm/xterm";
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { FakeTerminal, FakeWebLinksAddon, fit, ipc, resetTerminalMocks } from "../../test/terminalMocks";
import { XtermView } from "./XtermView";

vi.mock("../../lib/tauri", async () => (await import("../../test/terminalMocks")).ipc);
vi.mock("@xterm/xterm", async () => ({ Terminal: (await import("../../test/terminalMocks")).FakeTerminal }));
vi.mock("@xterm/addon-fit", async () => ({ FitAddon: (await import("../../test/terminalMocks")).FakeFitAddon }));
vi.mock("@xterm/addon-web-links", async () => ({ WebLinksAddon: (await import("../../test/terminalMocks")).FakeWebLinksAddon }));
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

  it("acknowledges output only once the terminal has processed it", async () => {
    render(<XtermView tabId="t1" cwd={null} active />);
    await waitFor(() => expect(ipc.ptySpawn).toHaveBeenCalled());

    act(() => ipc.outputHandlers[0](new Uint8Array([108, 115, 10])));
    expect(ipc.ptyAck).not.toHaveBeenCalled();

    act(() => FakeTerminal.instances[0].pendingWrites[0]());
    expect(ipc.ptyAck).toHaveBeenCalledWith(ipc.onPtyOutput.mock.calls[0][0], 3);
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

describe("XtermView links", () => {
  beforeEach(() => {
    resetTerminalMocks();
    useAppStore.setState(useAppStore.getInitialState());
  });

  const click = new MouseEvent("click");
  const range = { start: { x: 1, y: 1 }, end: { x: 2, y: 1 } };
  const written = (url: string) => FakeWebLinksAddon.handlers[0]?.(click, url);
  const hidden = (url: string) => (FakeTerminal.instances[0].options.linkHandler as ILinkHandler).activate(click, url, range);

  it.each([
    ["an address in the output", written],
    ["an address behind a text", hidden],
  ])("opens %s with the system", (_name, activate) => {
    render(<XtermView tabId="t1" cwd={null} active />);

    act(() => activate("http://localhost:5173/"));

    expect(ipc.openLink.mock.calls).toEqual([["http://localhost:5173/"]]);
  });

  it("says why a link could not be opened", async () => {
    ipc.openLink.mockRejectedValueOnce("open failed");
    render(<XtermView tabId="t1" cwd={null} active />);

    act(() => written("https://example.com"));

    await waitFor(() => expect(useAppStore.getState().notice).toBe("Could not open the link. open failed"));
  });
});
