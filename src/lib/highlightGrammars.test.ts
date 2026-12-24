import { createHighlighterCore } from "shiki/core";
// Loaded before the `v` flag is hidden: the engine keeps the `RegExp` it was loaded with.
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { afterEach, describe, expect, it, vi } from "vitest";

const loaded = vi.hoisted(() => [] as string[]);
vi.mock("@shikijs/langs-precompiled/typescript", async (original) => {
  loaded.push("typescript");
  return original();
});
vi.mock("@shikijs/langs-precompiled/tsx", async (original) => {
  loaded.push("tsx");
  return original();
});

const SAMPLES = {
  "a.ts": "export const add = async <T,>(a: T, b = 2): Promise<string> => `${a}` + /x+/.source; // note\n",
  "a.tsx": 'export function A({ items }: { items: string[] }) {\n  return <ul className="a">{items.map((item) => <li key={item}>{item}</li>)}</ul>;\n}\n',
};

/** A web view that does not know the `v` flag of regular expressions, as older ones do not. */
function withoutUnicodeSets(): void {
  vi.stubGlobal(
    "RegExp",
    new Proxy(RegExp, {
      construct(target, [pattern, flags]: [string, string?]) {
        if (flags?.includes("v")) throw new SyntaxError("Invalid regular expression flags");
        return new target(pattern, flags);
      },
    }),
  );
}

async function colored(path: keyof typeof SAMPLES) {
  vi.resetModules();
  const { colorFile } = await import("./highlight");
  return colorFile(SAMPLES[path], path, "github", false);
}

/** The colours of the grammar as Shiki ships it, asked of the library itself. */
async function asShipped(path: keyof typeof SAMPLES) {
  const [lang, grammar] = path === "a.ts" ? ["typescript", import("shiki/langs/typescript.mjs")] : ["tsx", import("shiki/langs/tsx.mjs")];
  const core = await createHighlighterCore({ themes: [import("shiki/themes/github-dark.mjs")], langs: [grammar], engine: createJavaScriptRegexEngine() });
  return core.codeToTokens(SAMPLES[path], { lang, theme: "github-dark" }).tokens.map((line) => line.map(({ content, color }) => ({ content, color })));
}

describe("the grammars of TypeScript", () => {
  afterEach(() => void vi.unstubAllGlobals());

  it("are precompiled only where the web view can read them, and colour the same", async () => {
    withoutUnicodeSets();
    await colored("a.ts");
    await colored("a.tsx");
    expect(loaded).toEqual([]);
    vi.unstubAllGlobals();

    for (const path of ["a.ts", "a.tsx"] as const) {
      const { lines } = await colored(path);

      expect(lines).toEqual(await asShipped(path));
      expect(lines?.[0].length).toBeGreaterThan(5);
    }
    expect(loaded).toEqual(["typescript", "tsx"]);
  });
});
