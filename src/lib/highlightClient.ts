/**
 * Colouring runs in a worker: its grammars take well over 100 MB, which only
 * comes back for certain when the thread holding them ends.
 */
import type { colorDiff as diffColors, colorFile as fileColors } from "./highlight";
import type { HighlightReply, HighlightRequest } from "./highlightRequest";

/** How long the worker waits for more work before it is ended. */
export const IDLE_MS = 30_000;

interface Waiting {
  resolve: (result: unknown) => void;
  reject: (error: string) => void;
}

/** A request before it is given its number. */
type Unnumbered<T> = T extends unknown ? Omit<T, "id"> : never;

const waiting = new Map<number, Waiting>();
let worker: Worker | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
let lastId = 0;

function stop(): void {
  clearTimeout(idle);
  worker?.terminate();
  worker = null;
}

function settle(reply: HighlightReply): void {
  const asked = waiting.get(reply.id);
  if (!asked) return;
  waiting.delete(reply.id);
  if ("error" in reply) asked.reject(reply.error);
  else asked.resolve(reply.result);
  if (waiting.size === 0) idle = setTimeout(stop, IDLE_MS);
}

function fail(reason: string): void {
  stop();
  const failed = [...waiting.values()];
  waiting.clear();
  for (const asked of failed) asked.reject(reason);
}

function start(): Worker {
  const started = new Worker(new URL("./highlight.worker.ts", import.meta.url), { type: "module" });
  started.onmessage = (event: MessageEvent<HighlightReply>) => settle(event.data);
  started.onerror = (event) => fail(event.message || "the highlighter stopped");
  return started;
}

function ask<T>(request: Unnumbered<HighlightRequest>): Promise<T> {
  clearTimeout(idle);
  worker ??= start();
  const id = ++lastId;
  const answered = new Promise<T>((resolve, reject) => waiting.set(id, { resolve: (result) => resolve(result as T), reject }));
  worker.postMessage({ ...request, id });
  return answered;
}

export const colorFile = (...args: Parameters<typeof fileColors>): ReturnType<typeof fileColors> => ask({ kind: "file", args });

export const colorDiff = (...args: Parameters<typeof diffColors>): ReturnType<typeof diffColors> => ask({ kind: "diff", args });
