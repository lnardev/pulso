import { describe, expect, it } from "vitest";
import { changeIds, sortChanges, treeMarks, commitKey, inlineChanges, splitAt, syncAction, commitMessage, diffKey, parseDiff, parseCommitKey, parseDiffKey, since, selectionOf, totals, visibleChanges } from "./changes";
import type { ChangedFile, LineStat } from "./tauri";

const stat = (added: number | null, removed: number | null): LineStat => ({ added, removed });
const file = (path: string, staged: LineStat | null, unstaged: LineStat | null): ChangedFile => ({
  path,
  oldPath: null,
  kind: "modified",
  staged,
  unstaged,
});

const files = [
  file("src/b.ts", stat(1, 0), stat(2, 3)),
  file("src/lib/a.ts", stat(5, 0), null),
  file("logo.png", null, stat(null, null)),
  file("README.md", null, stat(1, 1)),
];

describe("visibleChanges", () => {
  it.each([
    ["all", ["src/b.ts", "src/lib/a.ts", "logo.png", "README.md"], { added: 9, removed: 4 }],
    ["staged", ["src/b.ts", "src/lib/a.ts"], { added: 6, removed: 0 }],
    ["unstaged", ["src/b.ts", "logo.png", "README.md"], { added: 3, removed: 4 }],
  ] as const)("keeps the %s changes and adds up their lines", (filter, paths, sum) => {
    const changes = visibleChanges(files, filter);
    expect(changes.map((change) => change.file.path)).toEqual(paths);
    expect(totals(changes)).toEqual(sum);
  });

  it("marks files whose lines cannot be counted", () => {
    const counted = visibleChanges(files, "all").map((change) => change.counted);
    expect(counted).toEqual([true, true, false, true]);
  });
});

describe("sortChanges", () => {
  it("orders the files by their whole path, with those of the root among the folders", () => {
    const changes = visibleChanges(files, "all");

    expect(sortChanges(changes).map((change) => change.file.path)).toEqual(["logo.png", "README.md", "src/b.ts", "src/lib/a.ts"]);
  });

  it("leaves the list it was given as it was", () => {
    const changes = visibleChanges(files, "all");

    sortChanges(changes);

    expect(changes.map((change) => change.file.path)).toEqual(["src/b.ts", "src/lib/a.ts", "logo.png", "README.md"]);
  });
});

describe("parseDiff", () => {
  it("tells headers from changed lines, even when a change looks like a header", () => {
    const diff = [
      "diff --git a/q.sql b/q.sql",
      "--- a/q.sql",
      "+++ b/q.sql",
      "@@ -1,2 +1,2 @@",
      " select 1;",
      "--- old comment",
      "+++ new counter",
      "\\ No newline at end of file",
      "diff --git a/x b/x",
      "--- a/x",
      "",
    ].join("\n");

    expect(parseDiff(diff).map((line) => line.kind)).toEqual([
      "meta",
      "meta",
      "meta",
      "hunk",
      "context",
      "del",
      "add",
      "meta",
      "meta",
      "meta",
    ]);
  });

  it("has no lines for an empty diff", () => {
    expect(parseDiff("")).toEqual([]);
  });
});

describe("diffKey", () => {
  it("names a diff by its file and the sides shown, apart from any real path", () => {
    expect(parseDiffKey(diffKey("src/a.ts", "staged"))).toEqual({ path: "src/a.ts", filter: "staged" });
    expect(parseDiffKey(diffKey("a:b/c.ts", "all"))).toEqual({ path: "a:b/c.ts", filter: "all" });
  });

  it.each(["/code/api/a.ts", "C:\\code\\a.ts", "diff:/a.ts", "diff://nope/a.ts"])("does not take %s for a diff", (path) => {
    expect(parseDiffKey(path)).toBeNull();
  });
});

describe("selectionOf", () => {
  const none = new Set<string>();

  it("tells whether all, some or none of the paths are ticked", () => {
    expect(selectionOf(["a", "b"], none)).toBe("all");
    expect(selectionOf(["a", "b"], new Set(["a"]))).toBe("some");
    expect(selectionOf(["a", "b"], new Set(["a", "b", "z"]))).toBe("none");
    expect(selectionOf([], none)).toBe("none");
  });
});

describe("commitMessage", () => {
  it("joins the summary and the description with a blank line", () => {
    expect(commitMessage(" Fix it ", "")).toBe("Fix it");
    expect(commitMessage("Fix it", "  Because.\n")).toBe("Fix it\n\nBecause.");
  });
});

describe("commitKey", () => {
  const hash = "a".repeat(40);

  it("names the diff of a file of a commit, apart from real paths and other diffs", () => {
    expect(parseCommitKey(commitKey(hash, "src/a:b.ts"))).toEqual({ hash, path: "src/a:b.ts" });
    expect(parseDiffKey(commitKey(hash, "a.ts"))).toBeNull();
    expect(parseCommitKey(diffKey("a.ts", "all"))).toBeNull();
  });

  it.each(["commit://nothex/a.ts", "commit://abc/a.ts", `commit://${"a".repeat(40)}`, "/code/a.ts"])("does not take %s for one", (key) => {
    expect(parseCommitKey(key)).toBeNull();
  });
});

describe("since", () => {
  const now = 1_800_000_000_000;
  const ago = (seconds: number): number => now / 1000 - seconds;

  it("says how long ago, in the largest unit", () => {
    expect(since(ago(20), now)).toBe("just now");
    expect(since(ago(5 * 60), now)).toBe("5 minutes ago");
    expect(since(ago(60), now)).toBe("1 minute ago");
    expect(since(ago(3 * 3600), now)).toBe("3 hours ago");
    expect(since(ago(2 * 86400), now)).toBe("2 days ago");
    expect(since(ago(40 * 86400), now)).toBe("1 month ago");
    expect(since(ago(800 * 86400), now)).toBe("2 years ago");
  });

  it("never says a time in the future", () => {
    expect(since(ago(-500), now)).toBe("just now");
  });
});

describe("line numbers", () => {
  it("numbers each side from its hunk header", () => {
    const lines = parseDiff(["diff --git a/a b/a", "@@ -3,3 +3,3 @@ fn x()", " keep", "-old", "+new", "+extra", " tail", "@@ -20 +21,2 @@", "-gone", "+a", "+b", ""].join("\n"));

    expect(lines.map((line) => [line.kind, line.oldNo, line.newNo])).toEqual([
      ["meta", null, null],
      ["hunk", null, null],
      ["context", 3, 3],
      ["del", 4, null],
      ["add", null, 4],
      ["add", null, 5],
      ["context", 5, 6],
      ["hunk", null, null],
      ["del", 20, null],
      ["add", null, 21],
      ["add", null, 22],
    ]);
  });

  it("leaves the marker about a missing newline without numbers", () => {
    const lines = parseDiff("@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n");

    expect(lines.map((line) => [line.kind, line.oldNo, line.newNo])).toEqual([
      ["hunk", null, null],
      ["del", 1, null],
      ["meta", null, null],
      ["add", null, 1],
    ]);
  });
});

describe("inlineChanges", () => {
  const changes = (diff: string) => inlineChanges(parseDiff(diff));

  it("marks what differs between a removed line and the added one that replaces it", () => {
    const found = changes("@@ -1 +1 @@\n-import { a } from \"x\";\n+import { a, b } from \"x\";\n");

    expect(found.get(1)).toEqual([10, 10]);
    expect(found.get(2)).toEqual([10, 13]);
  });

  it("pairs the lines of a block one to one, in order", () => {
    const found = changes("@@ -1,2 +1,2 @@\n-aa 1\n-bb 2\n+aa 3\n+bb 4\n");

    expect([...found.keys()]).toEqual([1, 2, 3, 4]);
    expect(found.get(3)).toEqual([3, 4]);
  });

  it("never cuts a character in two, as with emoji that share half of their code", () => {
    const found = changes("@@ -1 +1 @@\n-x\u{1F600}y\n+x\u{1F601}y\n");

    expect(found.get(1)).toEqual([1, 3]);
    expect(found.get(2)).toEqual([1, 3]);
  });

  it("leaves a block alone when its sides do not pair up, or a line has nothing in common", () => {
    expect(changes("@@ -1 +1,2 @@\n-a\n+b\n+c\n").size).toBe(0);
    expect(changes("@@ -1 +1 @@\n-abc\n+xyz\n").size).toBe(0);
  });
});

describe("splitAt", () => {
  it("cuts the pieces of a line at a range, keeping their colours", () => {
    const pieces = [
      { content: "const ", color: "red" },
      { content: "name", color: "blue" },
      { content: " = 1;", color: "gray" },
    ];

    expect(splitAt(pieces, [4, 8])).toEqual([
      { content: "cons", color: "red", changed: false },
      { content: "t ", color: "red", changed: true },
      { content: "na", color: "blue", changed: true },
      { content: "me", color: "blue", changed: false },
      { content: " = 1;", color: "gray", changed: false },
    ]);
  });

  it("marks nothing when there is no range", () => {
    expect(splitAt([{ content: "ab", color: "red" }], null)).toEqual([{ content: "ab", color: "red", changed: false }]);
  });
});

describe("syncAction", () => {
  const branch = (upstream: string | null, ahead: number, behind: number) => ({ branch: "x", upstream, ahead, behind, prefix: "", files: [] });

  it("publishes a branch that follows nothing, pulls what is behind, pushes what is ahead, else fetches", () => {
    expect(syncAction(branch(null, 0, 0))).toBe("publish");
    expect(syncAction(branch("origin/x", 2, 1))).toBe("pull");
    expect(syncAction(branch("origin/x", 2, 0))).toBe("push");
    expect(syncAction(branch("origin/x", 0, 0))).toBe("fetch");
  });
});

describe("changeIds", () => {
  const diff = ["@@ -1,3 +1,3 @@", " keep", "-old", "+new", " tail", "@@ -9,2 +9,3 @@", " x", "+added", "+more", ""].join("\n");

  it("numbers the changed lines in the order of the diff, and groups them by hunk", () => {
    const { ids, hunks } = changeIds(parseDiff(diff));

    expect(ids).toEqual([null, null, 0, 1, null, null, null, 2, 3]);
    expect([...hunks]).toEqual([
      [0, [0, 1]],
      [5, [2, 3]],
    ]);
  });

  it("finds nothing to choose in a diff without hunks", () => {
    expect(changeIds(parseDiff("Binary files a/x and b/x differ\n")).ids).toEqual([null]);
  });
});

describe("selectionOf with lines left out", () => {
  it("is mixed when a ticked file has lines left out", () => {
    expect(selectionOf(["a", "b"], new Set(), new Set(["b"]))).toBe("some");
    expect(selectionOf(["b"], new Set(), new Set(["b"]))).toBe("some");
    expect(selectionOf(["a"], new Set(), new Set(["b"]))).toBe("all");
  });

  it("does not count lines left out of a file that is unticked", () => {
    expect(selectionOf(["b"], new Set(["b"]), new Set(["b"]))).toBe("none");
  });
});

describe("treeMarks", () => {
  const changed = (path: string, kind: ChangedFile["kind"] = "modified"): ChangedFile => ({ path, oldPath: null, kind, staged: null, unstaged: stat(1, 0) });

  it("marks each file by what happened to it, and every folder above it", () => {
    const marks = treeMarks([changed("src/lib/a.ts"), changed("new.md", "untracked")], "");

    expect([...marks]).toEqual([
      ["src", "inside"],
      ["src/lib", "inside"],
      ["src/lib/a.ts", "modified"],
      ["new.md", "untracked"],
    ]);
  });

  it("names them from the folder of the workspace, leaving out what is outside it", () => {
    const marks = treeMarks([changed("app/a.ts"), changed("apple/b.ts"), changed("root.ts")], "app/");

    expect([...marks]).toEqual([["a.ts", "modified"]]);
  });

  it("marks a nested repository, listed with a final slash, by its name", () => {
    expect([...treeMarks([changed("vendor/", "untracked")], "")]).toEqual([["vendor", "untracked"]]);
  });
});
