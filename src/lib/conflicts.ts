/** Where one conflict of a merge is written in a file; the numbers are those of its marker lines, from 1. */
export interface Conflict {
  start: number;
  /** The common ancestor, which only the diff3 styles write. */
  base: number | null;
  middle: number;
  end: number;
}

const marks = (line: string, marker: string): boolean => line === marker || line.startsWith(`${marker} `);

/** The conflicts written whole in `lines`. */
export function findConflicts(lines: Iterable<string>): Conflict[] {
  const found: Conflict[] = [];
  let start: number | null = null;
  let base: number | null = null;
  let middle: number | null = null;
  let number = 0;
  for (const line of lines) {
    number += 1;
    if (marks(line, "<<<<<<<")) [start, base, middle] = [number, null, null];
    else if (start === null) continue;
    else if (middle === null && marks(line, "|||||||")) base = number;
    else if (middle === null && line === "=======") middle = number;
    else if (middle !== null && marks(line, ">>>>>>>")) {
      found.push({ start, base, middle, end: number });
      start = null;
    }
  }
  return found;
}
