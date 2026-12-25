import { vi } from "vitest";
import type { GitStatus } from "../lib/tauri";

export const ipc = {
  homeDir: vi.fn(async () => "/home/user"),
  openLink: vi.fn(async (_url: string) => {}),
  gitBranch: vi.fn(async () => "main"),
  fsReadFile: vi.fn(async () => ({ text: "x", size: 1 })),
  gitStatus: vi.fn<() => Promise<GitStatus | null>>(async () => null),
  gitDiff: vi.fn(async () => "@@ -1 +1 @@\n+fresh\n"),
  gitDiffHead: vi.fn(async () => "@@ -1 +1 @@\n+fresh\n"),
  gitPull: vi.fn(async () => ""),
  gitPullAndPush: vi.fn(async () => ""),
  gitPush: vi.fn(async () => ""),
  gitUpdateFromMain: vi.fn(async () => ""),
  ptySpawn: vi.fn(async () => {}),
  ptyWrite: vi.fn(async () => {}),
  ptyResize: vi.fn(async () => {}),
  ptyKill: vi.fn(async () => {}),
  ptyAck: vi.fn(async () => {}),
  ptyDetach: vi.fn(async () => {}),
  machineSessions: vi.fn(async (): Promise<string[]> => []),
  confirmDisconnect: vi.fn(async () => true),
  confirmStop: vi.fn(async () => true),
  machineStop: vi.fn(async () => {}),
  machineCheck: vi.fn(async (): Promise<{ platform: string | null; daemon: string }> => ({ platform: null, daemon: "missing" })),
  linkHandlers: [] as Array<(link: { state: string; reason?: string }) => void>,
  onPtyLink: vi.fn(async (_sessionId: string, handler: (link: { state: string; reason?: string }) => void) => {
    ipc.linkHandlers.push(handler);
    return ipc.unlisten;
  }),
  unlisten: vi.fn(),
  exitHandlers: [] as Array<() => void>,
  historyHandlers: [] as Array<(bytes: Uint8Array) => void>,
  outputHandlers: [] as Array<(bytes: Uint8Array) => void>,
  onPtyOutput: vi.fn(async (_sessionId: string, handler: (bytes: Uint8Array) => void) => {
    ipc.outputHandlers.push(handler);
    return ipc.unlisten;
  }),
  onPtyHistory: vi.fn(async (_sessionId: string, handler: (bytes: Uint8Array) => void) => {
    ipc.historyHandlers.push(handler);
    return ipc.unlisten;
  }),
  onPtyExit: vi.fn(async (_sessionId: string, handler: () => void) => {
    ipc.exitHandlers.push(handler);
    return ipc.unlisten;
  }),
};

export class FakeTerminal {
  static instances: FakeTerminal[] = [];
  cols = 80;
  rows = 24;
  titleHandler: (title: string) => void = () => {};
  private current: Record<string, unknown>;
  get options(): Record<string, unknown> {
    return this.current;
  }
  /** As in xterm, what is assigned is merged into what was there. */
  set options(next: Record<string, unknown>) {
    this.current = { ...this.current, ...next };
  }
  constructor(options: Record<string, unknown> = {}) {
    this.current = { ...options };
    FakeTerminal.instances.push(this);
  }
  loadAddon(): void {}
  open(): void {}
  pendingWrites: Array<() => void> = [];
  written: Array<Uint8Array | string> = [];
  write(bytes: Uint8Array | string, processed: () => void = () => {}): void {
    this.written.push(bytes);
    this.pendingWrites.push(processed);
  }
  focus(): void {}
  blur = vi.fn();
  dispose(): void {}
  keyHandler: (event: KeyboardEvent) => boolean = () => true;
  attachCustomKeyEventHandler(handler: (event: KeyboardEvent) => boolean): void {
    this.keyHandler = handler;
  }
  /** What the terminal would send as typed. */
  type: (data: string) => void = () => {};
  onData(handler: (data: string) => void): void {
    this.type = handler;
  }
  onTitleChange(handler: (title: string) => void): void {
    this.titleHandler = handler;
  }
}

export const fit = {
  dimensions: { cols: 80, rows: 24 },
  observers: [] as Array<() => void>,
};

export class FakeFitAddon {
  proposeDimensions(): { cols: number; rows: number } {
    return fit.dimensions;
  }
  fit(): void {
    const terminal = FakeTerminal.instances.at(-1);
    if (terminal) Object.assign(terminal, fit.dimensions);
  }
}

export class FakeAddon {
  onContextLoss(): void {}
  dispose(): void {}
}

/** Keeps what opens a link found in the output. */
export class FakeWebLinksAddon extends FakeAddon {
  static handlers: Array<((event: MouseEvent, url: string) => void) | undefined> = [];
  constructor(handler?: (event: MouseEvent, url: string) => void) {
    super();
    FakeWebLinksAddon.handlers.push(handler);
  }
}

export function resetTerminalMocks(): void {
  vi.clearAllMocks();
  ipc.exitHandlers.length = 0;
  ipc.outputHandlers.length = 0;
  ipc.historyHandlers.length = 0;
  ipc.linkHandlers.length = 0;
  FakeTerminal.instances.length = 0;
  FakeWebLinksAddon.handlers.length = 0;
  fit.dimensions = { cols: 80, rows: 24 };
  fit.observers.length = 0;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        fit.observers.push(callback);
      }
      observe(): void {}
      disconnect(): void {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
    callback();
    return 0;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
}
