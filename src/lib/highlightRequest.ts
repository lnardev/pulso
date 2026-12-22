import { colorDiff, colorFile } from "./highlight";

export type HighlightRequest =
  | { id: number; kind: "file"; args: Parameters<typeof colorFile> }
  | { id: number; kind: "diff"; args: Parameters<typeof colorDiff> };

export type HighlightReply = { id: number; result: unknown } | { id: number; error: string };

/** What the worker does with each message; a failure travels back as its text. */
export async function answer(request: HighlightRequest): Promise<HighlightReply> {
  try {
    const result = request.kind === "file" ? await colorFile(...request.args) : await colorDiff(...request.args);
    return { id: request.id, result };
  } catch (error) {
    return { id: request.id, error: String(error) };
  }
}
