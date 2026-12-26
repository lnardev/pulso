import { createHighlighterCore, type HighlighterCore, type LanguageInput, type ThemeInput } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import type { SyntaxTheme } from "./appearance";
import type { DiffLine, DiffLineKind } from "./changes";
import { linesOf } from "./text";

export interface Token {
  content: string;
  color?: string;
}

export interface Coloring {
  background: string;
  foreground: string;
  /** One entry per line of the diff; `null` for a header or a line left plain. */
  lines: (Token[] | null)[];
}

export interface FileColoring {
  background: string;
  foreground: string;
  /** One entry per line of the file; `null` when it is left plain. */
  lines: Token[][] | null;
}

/** Colouring more than this would freeze the window. */
const MAX_COLORED_LINES = 2000;

interface Variant {
  name: string;
  load: ThemeInput;
}

const githubDark: Variant = { name: "github-dark", load: () => import("shiki/themes/github-dark.mjs") };
const githubLight: Variant = { name: "github-light", load: () => import("shiki/themes/github-light.mjs") };
const mocha: Variant = { name: "catppuccin-mocha", load: () => import("shiki/themes/catppuccin-mocha.mjs") };
const latte: Variant = { name: "catppuccin-latte", load: () => import("shiki/themes/catppuccin-latte.mjs") };
const dracula: Variant = { name: "dracula", load: () => import("shiki/themes/dracula.mjs") };
const tokyoNight: Variant = { name: "tokyo-night", load: () => import("shiki/themes/tokyo-night.mjs") };
const oneDark: Variant = { name: "one-dark-pro", load: () => import("shiki/themes/one-dark-pro.mjs") };
const oneLight: Variant = { name: "one-light", load: () => import("shiki/themes/one-light.mjs") };
const nord: Variant = { name: "nord", load: () => import("shiki/themes/nord.mjs") };
const gruvboxDark: Variant = { name: "gruvbox-dark-medium", load: () => import("shiki/themes/gruvbox-dark-medium.mjs") };
const gruvboxLight: Variant = { name: "gruvbox-light-medium", load: () => import("shiki/themes/gruvbox-light-medium.mjs") };
const solarizedDark: Variant = { name: "solarized-dark", load: () => import("shiki/themes/solarized-dark.mjs") };
const solarizedLight: Variant = { name: "solarized-light", load: () => import("shiki/themes/solarized-light.mjs") };

/** Dracula, Tokyo Night and Nord have no light variant. */
const THEMES: Record<SyntaxTheme, { dark: Variant; light: Variant }> = {
  github: { dark: githubDark, light: githubLight },
  catppuccin: { dark: mocha, light: latte },
  dracula: { dark: dracula, light: dracula },
  "tokyo-night": { dark: tokyoNight, light: tokyoNight },
  one: { dark: oneDark, light: oneLight },
  nord: { dark: nord, light: nord },
  gruvbox: { dark: gruvboxDark, light: gruvboxLight },
  solarized: { dark: solarizedDark, light: solarizedLight },
};

/** Whether this engine reads the regular expressions of the precompiled grammars. */
function readsUnicodeSets(): boolean {
  try {
    new RegExp("", "v");
    return true;
  } catch {
    return false;
  }
}

/**
 * TypeScript takes about half as long to colour the first time with its grammar
 * precompiled, and comes out the same. Several other languages do not.
 */
const LANGUAGES = {
  c: () => import("shiki/langs/c.mjs"),
  cpp: () => import("shiki/langs/cpp.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  java: () => import("shiki/langs/java.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  kotlin: () => import("shiki/langs/kotlin.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  php: () => import("shiki/langs/php.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  ruby: () => import("shiki/langs/ruby.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  shellscript: () => import("shiki/langs/shellscript.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  swift: () => import("shiki/langs/swift.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  tsx: () => (readsUnicodeSets() ? import("@shikijs/langs-precompiled/tsx") : import("shiki/langs/tsx.mjs")),
  typescript: () => (readsUnicodeSets() ? import("@shikijs/langs-precompiled/typescript") : import("shiki/langs/typescript.mjs")),
  yaml: () => import("shiki/langs/yaml.mjs"),
} satisfies Record<string, LanguageInput>;

type Language = keyof typeof LANGUAGES;

const EXTENSIONS = new Map<string, Language>(
  Object.entries({
    c: "c", h: "c", cc: "cpp", cpp: "cpp", hpp: "cpp", css: "css", go: "go", html: "html", htm: "html", java: "java",
    js: "javascript", cjs: "javascript", mjs: "javascript", json: "json", jsx: "jsx", kt: "kotlin", md: "markdown",
    php: "php", py: "python", rb: "ruby", rs: "rust", sh: "shellscript", bash: "shellscript", zsh: "shellscript",
    sql: "sql", swift: "swift", toml: "toml", tsx: "tsx", ts: "typescript", cts: "typescript", mts: "typescript",
    yaml: "yaml", yml: "yaml",
  } satisfies Record<string, Language>),
);

const CODE_KINDS: ReadonlySet<DiffLineKind> = new Set(["add", "del", "context"]);

/** Runs of code between headers; colour never carries from one to the next. */
function codeRuns(lines: readonly DiffLine[]): number[][] {
  const runs: number[][] = [[]];
  lines.forEach((line, index) => {
    if (CODE_KINDS.has(line.kind)) runs[runs.length - 1].push(index);
    else runs.push([]);
  });
  return runs.filter((run) => run.length > 0);
}

/** Colours one side of a run, old or new, as the piece of source it was. */
function colorSide(lines: readonly DiffLine[], run: number[], own: "add" | "del", tokenize: (code: string) => Token[][], into: Coloring["lines"]): void {
  const side = run.filter((index) => lines[index].kind === own || lines[index].kind === "context");
  const tokens = tokenize(side.map((index) => lines[index].text.slice(1).replaceAll("\r", "")).join("\n"));
  side.forEach((index, position) => {
    into[index] = tokens[position] ?? null;
  });
}

let highlighter: Promise<HighlighterCore> | undefined;

interface Painter {
  background: string;
  foreground: string;
  /** `null` when the kind of file is unknown or there is too much of it. */
  tokenize: ((code: string) => Token[][]) | null;
}

/** What is needed to colour `lineCount` lines of `path` in the chosen highlight theme. */
async function painterFor(path: string, theme: SyntaxTheme, light: boolean, lineCount: number): Promise<Painter> {
  // The JavaScript engine: the content security policy allows no WebAssembly.
  highlighter ??= createHighlighterCore({ themes: [], langs: [], engine: createJavaScriptRegexEngine({ forgiving: true }) });
  const core = await highlighter;
  const { name, load } = THEMES[theme][light ? "light" : "dark"];
  await core.loadTheme(load);
  const { bg: background, fg: foreground } = core.getTheme(name);
  const language = EXTENSIONS.get(path.slice(path.lastIndexOf(".") + 1).toLowerCase());
  if (!language || lineCount > MAX_COLORED_LINES) return { background, foreground, tokenize: null };

  await core.loadLanguage(LANGUAGES[language]);
  const tokenize = (code: string): Token[][] =>
    core
      .codeToTokens(code, { lang: language, theme: name, tokenizeMaxLineLength: 1000 })
      .tokens.map((line) => line.map(({ content, color }) => ({ content, color })));
  return { background, foreground, tokenize };
}

/** The colours of a diff of `path`. */
export async function colorDiff(lines: readonly DiffLine[], path: string, theme: SyntaxTheme, light: boolean): Promise<Coloring> {
  const { background, foreground, tokenize } = await painterFor(path, theme, light, lines.length);
  const colored: Coloring["lines"] = lines.map(() => null);
  if (tokenize) {
    for (const run of codeRuns(lines)) {
      colorSide(lines, run, "del", tokenize, colored);
      colorSide(lines, run, "add", tokenize, colored);
    }
  }
  return { background, foreground, lines: colored };
}

/** The colours of the whole file at `path`. */
export async function colorFile(text: string, path: string, theme: SyntaxTheme, light: boolean): Promise<FileColoring> {
  const source = linesOf(text);
  const { background, foreground, tokenize } = await painterFor(path, theme, light, source.length);
  return { background, foreground, lines: tokenize?.(source.join("\n")) ?? null };
}
