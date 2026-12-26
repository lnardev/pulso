import { describe, expect, it } from "vitest";
import { SYNTAX_THEMES } from "./appearance";
import { parseDiff } from "./changes";
import { colorDiff, colorFile } from "./highlight";

const diff = (...body: string[]) => parseDiff(["diff --git a/a.ts b/a.ts", ...body, ""].join("\n"));
const SAMPLE = diff("@@ -1 +1 @@", "-const amount = 1;", "+const amount: number = 2;", " // done");

const colorsOf = (tokens: { content: string; color?: string }[] | null | undefined) => new Set(tokens?.map((token) => token.color));
const written = (tokens: { content: string }[] | null) => tokens?.map((token) => token.content).join("");

describe("colorDiff", () => {
  it.each(SYNTAX_THEMES)("has the %s theme, for a dark and a light window", async (theme) => {
    for (const light of [false, true]) {
      const coloring = await colorDiff(SAMPLE, "src/a.ts", theme, light);
      expect(coloring.background).toMatch(/^#[0-9a-f]{3,8}/i);
      expect(coloring.foreground).toMatch(/^#[0-9a-f]{3,8}/i);
      expect(colorsOf(coloring.lines[2]).size).toBeGreaterThan(1);
    }
  });

  it("colours each line of code and keeps its text, leaving headers alone", async () => {
    const { lines } = await colorDiff(SAMPLE, "src/a.ts", "github", false);

    expect(lines.map(written)).toEqual([undefined, undefined, "const amount = 1;", "const amount: number = 2;", "// done"]);
    expect(lines[0]).toBeNull();
    expect(lines[1]).toBeNull();
  });

  it("does not let a removed comment opener colour the added lines, nor one part the next", async () => {
    const lines = diff("@@ -1 +1 @@", "-/*", "+const a = 1;", "@@ -9 +9 @@", "+const b = 2;");
    const coloring = await colorDiff(lines, "a.ts", "github", false);
    const keyword = coloring.lines[3]?.[0];

    expect(keyword?.content).toBe("const");
    expect(coloring.lines[5]?.[0]).toEqual(keyword);
  });

  it("uses the light variant of a theme that has one", async () => {
    const background = async (theme: "github" | "dracula", light: boolean) => (await colorDiff([], "a.ts", theme, light)).background;

    expect(await background("github", true)).not.toBe(await background("github", false));
    expect(await background("dracula", true)).toBe(await background("dracula", false));
  });

  it.each([
    ["a file of an unknown kind", "notes.xyz", 1],
    ["a diff too long to colour without freezing", "a.ts", 2001],
  ])("gives only the theme's colours to %s", async (_label, path, length) => {
    const lines = diff("@@ -0,0 +1 @@", ...Array.from({ length }, () => "+const a = 1;"));
    const coloring = await colorDiff(lines, path, "nord", false);

    expect(coloring.background).not.toBe("");
    expect(coloring.lines.every((line) => line === null)).toBe(true);
  });

  it.each(["a.rs", "a.py", "a.go", "a.php", "a.json", "a.md", "a.tsx", "a.css", "a.sh", "a.yml"])("knows %s", async (path) => {
    const { lines } = await colorDiff(diff("@@ -0,0 +1 @@", '+x = "a"'), path, "github", false);
    expect(lines.at(-1)).not.toBeNull();
  });
});

describe("colorFile", () => {
  it("colours every line of a file by its extension and keeps its text", async () => {
    const { lines } = await colorFile("const a = 1;\r\n// done", "src/a.ts", "github", false);

    expect(lines?.map(written)).toEqual(["const a = 1;", "// done"]);
    expect(colorsOf(lines?.[0]).size).toBeGreaterThan(1);
  });

  it.each([
    ["a file of an unknown kind", "notes.xyz", "a"],
    ["a very long file", "long.ts", "x\n".repeat(2001)],
  ])("leaves %s plain, on the theme's background", async (_case, path, text) => {
    const coloring = await colorFile(text, path, "github", false);

    expect(coloring.lines).toBeNull();
    expect(coloring.background).toMatch(/^#[0-9a-f]{3,8}/i);
  });
});

describe("the .htm extension", () => {
  it("is coloured as HTML", async () => {
    const { lines } = await colorFile("<p>a</p>", "page.htm", "github", false);

    expect(lines).not.toBeNull();
  });
});
