import type { ChangedFile, ChangeKind, LineStat } from "./tauri";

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

/** Classifies each line of a unified diff. Outside a hunk, everything is a header. */
export function parseDiff(diff: string): DiffLine[] {
  const lines = diff.split("\n");
  if (lines.at(-1) === "") lines.pop();
  let inHunk = false;
  return lines.map((text) => {
    if (text.startsWith("@@")) {
      inHunk = true;
      return { kind: "hunk", text };
    }
    if (text.startsWith("diff ")) inHunk = false;
    return { kind: (inHunk ? LINE_KINDS[text.charAt(0)] : undefined) ?? "meta", text };
  });
}

/** What can be done to a file, by the side of it that exists. */
export const canStage = (file: ChangedFile): boolean => file.unstaged !== null;
export const canUnstage = (file: ChangedFile): boolean => file.staged !== null;
export const canDiscard = (file: ChangedFile): boolean => file.unstaged !== null && file.kind !== "conflicted";

/** The paths of the files at or under a node. */
export const pathsIn = (node: ChangeNode): string[] => (node.kind === "file" ? [node.change.file.path] : node.children.flatMap(pathsIn));

/** Whether all, some or none of `paths` are ticked, given what is unticked. */
export function selectionOf(paths: readonly string[], excluded: ReadonlySet<string>): "all" | "some" | "none" {
  const ticked = paths.filter((path) => !excluded.has(path)).length;
  if (ticked === 0) return "none";
  return ticked === paths.length ? "all" : "some";
}

/** The summary, then the description after a blank line. */
export const commitMessage = (summary: string, description: string): string =>
  [summary.trim(), description.trim()].filter((part) => part !== "").join("\n\n");
