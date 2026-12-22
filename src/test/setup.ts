import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import type { HighlightRequest } from "../lib/highlightRequest";

class ResizeObserverStub implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
globalThis.ResizeObserver = ResizeObserverStub;
/** jsdom has no workers: the highlighter answers in this thread, so tests can still mock it. */
class WorkerStub {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  postMessage(request: HighlightRequest): void {
    void import("../lib/highlightRequest").then(async ({ answer }) => this.onmessage?.({ data: await answer(request) }));
  }
  terminate(): void {
    this.onmessage = null;
  }
}
globalThis.Worker = WorkerStub as unknown as typeof Worker;
// xterm probes the canvas on import; jsdom has none and logs a warning.
HTMLCanvasElement.prototype.getContext = () => null;

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});
