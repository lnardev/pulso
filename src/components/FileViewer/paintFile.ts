import type { FileColoring } from "../../lib/highlight";
import type { Paint } from "../../lib/useColoring";

// Loaded when first needed, so the highlighter does not slow down the start.
export const paintFile: Paint<string, FileColoring> = async (text, path, theme, light) =>
  (await import("../../lib/highlight")).colorFile(text, path, theme, light);
