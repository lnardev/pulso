import type { FileColoring } from "../../lib/highlight";
import { colorFile } from "../../lib/highlightClient";
import type { Paint } from "../../lib/useColoring";

export const paintFile: Paint<string, FileColoring> = colorFile;
