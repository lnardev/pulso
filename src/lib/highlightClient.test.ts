import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HighlightReply, HighlightRequest } from "./highlightRequest";

class FakeWorker {
  static started: FakeWorker[] = [];
  asked: HighlightRequest[] = [];
  terminated = false;
  onmessage: ((event: { data: HighlightReply }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;

  constructor() {
    FakeWorker.started.push(this);
  }
  postMessage(request: HighlightRequest): void {
    this.asked.push(request);
  }
  terminate(): void {
    this.terminated = true;
  }
  answer(index: number, rest: { result: unknown } | { error: string }): void {
    this.onmessage?.({ data: { id: this.asked[index].id, ...rest } as HighlightReply });
  }
}

let client: typeof import("./highlightClient");
const file = () => client.colorFile("let a = 1;", "a.ts", "github", false);
const painted = { background: "#000", foreground: "#fff", lines: null };

describe("highlightClient", () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal("Worker", FakeWorker);
    FakeWorker.started = [];
    vi.resetModules();
    client = await import("./highlightClient");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("starts no worker until something is to be coloured", () => {
    expect(FakeWorker.started).toHaveLength(0);
  });

  it("gives each caller its own answer, whatever the order they come in", async () => {
    const first = file();
    const second = client.colorDiff([], "b.ts", "nord", true);
    const [worker] = FakeWorker.started;
    expect(worker.asked.map((request) => request.kind)).toEqual(["file", "diff"]);

    worker.answer(1, { result: "second" });
    worker.answer(0, { result: "first" });

    await expect(first).resolves.toBe("first");
    await expect(second).resolves.toBe("second");
  });

  it("ends the worker once it has had nothing to do for a while, and starts another when needed", async () => {
    const asked = file();
    const [worker] = FakeWorker.started;
    await vi.advanceTimersByTimeAsync(client.IDLE_MS * 2);
    expect(worker.terminated).toBe(false);

    worker.answer(0, { result: painted });
    await asked;
    await vi.advanceTimersByTimeAsync(client.IDLE_MS - 1);
    expect(worker.terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(worker.terminated).toBe(true);

    void file();
    expect(FakeWorker.started).toHaveLength(2);
  });

  it("keeps the worker while another request arrives before the time is up", async () => {
    const asked = file();
    const [worker] = FakeWorker.started;
    worker.answer(0, { result: painted });
    await asked;
    await vi.advanceTimersByTimeAsync(client.IDLE_MS - 1);

    void file();
    await vi.advanceTimersByTimeAsync(client.IDLE_MS);

    expect(worker.terminated).toBe(false);
    expect(FakeWorker.started).toHaveLength(1);
  });

  it("fails the request that could not be coloured", async () => {
    const asked = file();
    FakeWorker.started[0].answer(0, { error: "bad grammar" });
    await expect(asked).rejects.toBe("bad grammar");
  });

  it("fails every waiting request if the worker breaks, and starts afresh", async () => {
    const waiting = [file(), file()];
    const [worker] = FakeWorker.started;

    worker.onerror?.({ message: "out of memory" });

    for (const asked of waiting) await expect(asked).rejects.toBe("out of memory");
    expect(worker.terminated).toBe(true);
    void file();
    expect(FakeWorker.started).toHaveLength(2);
  });
});
