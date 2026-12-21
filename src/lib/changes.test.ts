import { describe, expect, it } from "vitest";
import { buildChangeTree, commitMessage, diffKey, parseDiff, parseDiffKey, pathsIn, selectionOf, totals, visibleChanges } from "./changes";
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

describe("buildChangeTree", () => {
  it("groups by folder, folders first, with the lines of everything inside", () => {
    const tree = buildChangeTree(visibleChanges(files, "all"));

    expect(tree.map((node) => node.name)).toEqual(["src", "logo.png", "README.md"]);
    const [src] = tree;
    if (src.kind !== "folder") throw new Error("expected a folder");
    expect([src.path, src.added, src.removed]).toEqual(["src", 8, 3]);
    expect(src.children.map((node) => node.name)).toEqual(["lib", "b.ts"]);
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

describe("pathsIn", () => {
  it("lists the files under a folder, and a file by itself", () => {
    const tree = buildChangeTree(visibleChanges([file("src/a.ts", null, stat(1, 0)), file("src/ui/b.ts", null, stat(1, 0)), file("c.ts", null, stat(1, 0))], "all"));
    const folder = tree.find((node) => node.kind === "folder");

    expect(pathsIn(folder!)).toEqual(["src/ui/b.ts", "src/a.ts"]);
    expect(pathsIn(tree.find((node) => node.kind === "file")!)).toEqual(["c.ts"]);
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
