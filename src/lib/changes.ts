import type { ChangedFile, ChangeKind, GitStatus, LineStat } from "./tauri";

export type ChangeFilter = "all" | "staged" | "unstaged";

const FILTERS: readonly ChangeFilter[] = ["all", "staged", "unstaged"];
const DIFF_PREFIX = "diff://";

/**
 * What a diff tab is called among the open files: a name no real path can
 * have, so a file and its diff are two tabs.
 */
export const diffKey = (path: string, filter: ChangeFilter): string => `${DIFF_PREFIX}${filter}/${path}`;

/** The file and sides a diff tab shows; `null` for the key of an ordinary file. */
export function parseDiffKey(key: string): { path: string; filter: ChangeFilter } | null {
  if (!key.startsWith(DIFF_PREFIX)) return null;
  const rest = key.slice(DIFF_PREFIX.length);
  const slash = rest.indexOf("/");
  const filter = FILTERS.find((entry) => entry === rest.slice(0, slash));
  return slash > 0 && filter ? { path: rest.slice(slash + 1), filter } : null;
}

const COMMIT_PREFIX = "commit://";

/** What the diff of a file of a commit is called among the open files, apart from real paths and working tree diffs. */
export const commitKey = (hash: string, path: string): string => `${COMMIT_PREFIX}${hash}/${path}`;

/** The commit and file a commit diff tab shows; `null` for any other key. */
export function parseCommitKey(key: string): { hash: string; path: string } | null {
  const match = /^commit:\/\/([0-9a-f]{7,64})\/(.+)$/s.exec(key);
  return match?.[1] && match[2] ? { hash: match[1], path: match[2] } : null;
}

const UNITS: readonly (readonly [string, number])[] = [
  ["year", 31_536_000],
  ["month", 2_592_000],
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
];

/** How long ago `seconds` since the epoch was, in the largest unit that fits. */
export function since(seconds: number, now: number = Date.now()): string {
  const elapsed = now / 1000 - seconds;
  for (const [unit, length] of UNITS) {
    const count = Math.floor(elapsed / length);
    if (count >= 1) return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
  }
  return "just now";
}

export const CHANGE_MARKS: Record<ChangeKind, string> = { modified: "M", added: "A", deleted: "D", renamed: "R", untracked: "U", conflicted: "C" };

/** The same set with `item` put in, or taken out. */
export function toggled<T>(set: ReadonlySet<T>, item: T): ReadonlySet<T> {
  const next = new Set(set);
  if (!next.delete(item)) next.add(item);
  return next;
}

export interface Change {
  file: ChangedFile;
  added: number;
  removed: number;
  /** False for binary and oversized files, whose lines are unknown. */
  counted: boolean;
}

export interface LineTotals {
  added: number;
  removed: number;
}

export type ChangeNode =
  | ({ kind: "folder"; name: string; path: string; children: ChangeNode[] } & LineTotals)
  | { kind: "file"; name: string; change: Change };

export type DiffLineKind = "add" | "del" | "hunk" | "context" | "meta";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  /** The line's number in the old file, for removed and unchanged lines. */
  oldNo: number | null;
  /** The line's number in the new file, for added and unchanged lines. */
  newNo: number | null;
}

export const totals = (changes: readonly LineTotals[]): LineTotals =>
  changes.reduce((sum, change) => ({ added: sum.added + change.added, removed: sum.removed + change.removed }), { added: 0, removed: 0 });

export function visibleChanges(files: readonly ChangedFile[], filter: ChangeFilter): Change[] {
  return files.flatMap((file) => {
    const sides = [filter === "unstaged" ? null : file.staged, filter === "staged" ? null : file.unstaged].filter(
      (side): side is LineStat => side !== null,
    );
    if (sides.length === 0) return [];
    const sum = totals(sides.map((side) => ({ added: side.added ?? 0, removed: side.removed ?? 0 })));
    return [{ file, ...sum, counted: sides.some((side) => side.added !== null) }];
  });
}

/** Folders first, then files, each ordered by name. */
export function buildChangeTree(changes: readonly Change[], folder = ""): ChangeNode[] {
  const subfolders = new Map<string, Change[]>();
  const leaves: ChangeNode[] = [];
  for (const change of changes) {
    const [name, ...deeper] = change.file.path.slice(folder.length).split("/");
    // An untracked repository is reported as `name/`, which is a leaf.
    if (deeper.join("") === "") leaves.push({ kind: "file", name, change });
    else subfolders.set(name, [...(subfolders.get(name) ?? []), change]);
  }
  const folders = [...subfolders].map(([name, inside]): ChangeNode => {
    const path = `${folder}${name}`;
    return { kind: "folder", name, path, ...totals(inside), children: buildChangeTree(inside, `${path}/`) };
  });
  const byName = (a: ChangeNode, b: ChangeNode): number => a.name.localeCompare(b.name);
  return [...folders.sort(byName), ...leaves.sort(byName)];
}

const LINE_KINDS: Record<string, DiffLineKind> = { "+": "add", "-": "del", " ": "context" };

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** Classifies and numbers each line of a unified diff. Outside a hunk, everything is a header. */
export function parseDiff(diff: string): DiffLine[] {
  const lines = diff.split("\n");
  if (lines.at(-1) === "") lines.pop();
  let inHunk = false;
  let [oldNo, newNo] = [0, 0];
  return lines.map((text): DiffLine => {
    const hunk = HUNK.exec(text);
    if (hunk) {
      inHunk = true;
      [oldNo, newNo] = [Number(hunk[1]), Number(hunk[2])];
      return { kind: "hunk", text, oldNo: null, newNo: null };
    }
    if (text.startsWith("@@")) {
      inHunk = true;
      return { kind: "hunk", text, oldNo: null, newNo: null };
    }
    if (text.startsWith("diff ")) inHunk = false;
    const kind = (inHunk ? LINE_KINDS[text.charAt(0)] : undefined) ?? "meta";
    return {
      kind,
      text,
      oldNo: kind === "del" || kind === "context" ? oldNo++ : null,
      newNo: kind === "add" || kind === "context" ? newNo++ : null,
    };
  });
}

const isHighSurrogate = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;
const isLowSurrogate = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;

/** Where two versions of a line differ in the new one, past what they share at both ends. */
function differing(before: string, after: string): { old: [number, number]; now: [number, number] } | null {
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) start++;
  let end = 0;
  while (end < shortest - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  // A character made of two units is changed whole, not cut between them.
  if (start > 0 && isHighSurrogate(before.charCodeAt(start - 1))) start--;
  if (end > 0 && isLowSurrogate(before.charCodeAt(before.length - end))) end--;
  // Nothing in common leaves nothing to point at: the whole line is the change.
  if (start === 0 && end === 0) return null;
  return { old: [start, before.length - end], now: [start, after.length - end] };
}

/**
 * For each removed line and the added line that replaces it, the range of characters that
 * changed. Only blocks with as many removed as added lines are paired, in order.
 */
export function inlineChanges(lines: readonly DiffLine[]): Map<number, [number, number]> {
  const found = new Map<number, [number, number]>();
  let index = 0;
  while (index < lines.length) {
    if (lines[index].kind !== "del") {
      index++;
      continue;
    }
    const first = index;
    while (lines[index]?.kind === "del") index++;
    const middle = index;
    while (lines[index]?.kind === "add") index++;
    if (index - middle !== middle - first) continue;
    const pairs = Array.from({ length: middle - first }, (_, offset) => differing(lines[first + offset].text.slice(1), lines[middle + offset].text.slice(1)));
    pairs.forEach((pair, offset) => pair && found.set(first + offset, pair.old));
    pairs.forEach((pair, offset) => pair && found.set(middle + offset, pair.now));
  }
  return found;
}

export interface Piece {
  content: string;
  color?: string;
  /** Whether it lies in the range that changed. */
  changed: boolean;
}

/** The pieces of a line, cut where `range` starts and ends. */
export function splitAt(pieces: readonly { content: string; color?: string }[], range: readonly [number, number] | null): Piece[] {
  let offset = 0;
  return pieces.flatMap((piece): Piece[] => {
    const [from, to] = [offset, offset + piece.content.length];
    offset = to;
    const [start, end] = range ? [Math.max(range[0], from) - from, Math.min(range[1], to) - from] : [0, 0];
    const cuts = end > start ? [0, start, end, piece.content.length] : [0, piece.content.length];
    return cuts.slice(1).flatMap((cut, index) => {
      const content = piece.content.slice(cuts[index], cut);
      const changed = cuts.length === 4 && index === 1;
      return content === "" ? [] : [{ content, color: piece.color, changed }];
    });
  });
}

/** What can be done to a file, by the side of it that exists. */
export const canStage = (file: ChangedFile): boolean => file.unstaged !== null;
export const canUnstage = (file: ChangedFile): boolean => file.staged !== null;
export const canDiscard = (file: ChangedFile): boolean => file.unstaged !== null && file.kind !== "conflicted";

/** The paths of the files at or under a node. */
export const pathsIn = (node: ChangeNode): string[] => (node.kind === "file" ? [node.change.file.path] : node.children.flatMap(pathsIn));

/**
 * Whether all, some or none of `paths` are ticked, given what is unticked. A ticked file
 * with some of its lines left out (`partial`) counts as only some.
 */
export function selectionOf(paths: readonly string[], excluded: ReadonlySet<string>, partial: ReadonlySet<string> = new Set()): "all" | "some" | "none" {
  const ticked = paths.filter((path) => !excluded.has(path));
  if (ticked.length === 0) return "none";
  return ticked.length === paths.length && !ticked.some((path) => partial.has(path)) ? "all" : "some";
}

/**
 * The number of each changed line of a diff, in the order the diff lists them, and for each
 * hunk (by the index of its header) the numbers of its lines. Other lines have none.
 */
export function changeIds(lines: readonly DiffLine[]): { ids: (number | null)[]; hunks: Map<number, number[]> } {
  const hunks = new Map<number, number[]>();
  let [count, hunk] = [0, -1];
  const ids = lines.map((line, index) => {
    if (line.kind === "hunk") {
      hunk = index;
      hunks.set(hunk, []);
    }
    if (line.kind !== "add" && line.kind !== "del") return null;
    hunks.get(hunk)?.push(count);
    return count++;
  });
  return { ids, hunks };
}

/** The summary, then the description after a blank line. */
export const commitMessage = (summary: string, description: string): string =>
  [summary.trim(), description.trim()].filter((part) => part !== "").join("\n\n");

export type SyncAction = "publish" | "pull" | "push" | "fetch";

/** What to do with the remote next: what is behind comes first, then what is ahead. */
export function syncAction({ upstream, ahead, behind }: Pick<GitStatus, "upstream" | "ahead" | "behind">): SyncAction {
  if (upstream === null) return "publish";
  if (behind > 0) return "pull";
  return ahead > 0 ? "push" : "fetch";
}
