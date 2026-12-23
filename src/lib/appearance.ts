export const THEME_CHOICES = ["system", "light", "dark", "zinc", "midnight", "claude", "ghostty", "nikus", "black"] as const;

export const SYNTAX_THEMES = ["github", "catppuccin", "dracula", "tokyo-night", "one", "nord", "gruvbox", "solarized"] as const;

export type SyntaxTheme = (typeof SYNTAX_THEMES)[number];
export type ThemeChoice = (typeof THEME_CHOICES)[number];

export interface Appearance {
  /** `system` follows the computer between Light and Dark. */
  theme: ThemeChoice;
  /** Percentage of the whole window. */
  zoom: number;
  /** Empty for the system's font. */
  uiFont: string;
  uiSize: number;
  /** How heavy the text of the interface is; the terminal has its own. */
  uiWeight: number;
  /** How much of the theme's text colour the interface shows, in percent; the terminal keeps its own. */
  uiBrightness: number;
  /** The text of a rendered markdown file. */
  contentSize: number;
  /** The font of code, diffs and terminals; empty for the built-in list. */
  fontFamily: string;
  /** The size of the terminal. */
  fontSize: number;
  /** The size of the code in Files and of the diffs in Changes. */
  codeSize: number;
  /** The names in the file tree and in its search. */
  treeSize: number;
  fontWeight: number;
  /** Percentage of the terminal font's own line height. */
  lineHeight: number;
  /** The colours of code, whatever the app's theme. */
  syntaxTheme: SyntaxTheme;
}

export const DEFAULT_APPEARANCE: Appearance = {
  theme: "dark",
  zoom: 100,
  uiFont: "",
  uiSize: 14,
  uiWeight: 300,
  uiBrightness: 85,
  contentSize: 14,
  fontFamily: "",
  fontSize: 13,
  codeSize: 12,
  treeSize: 15,
  fontWeight: 400,
  lineHeight: 100,
  syntaxTheme: "github",
};

export const LIMITS = {
  zoom: { min: 50, max: 200, step: 10 },
  uiSize: { min: 11, max: 20, step: 1 },
  uiWeight: { min: 100, max: 900, step: 100 },
  uiBrightness: { min: 50, max: 100, step: 5 },
  contentSize: { min: 10, max: 28, step: 1 },
  fontSize: { min: 8, max: 32, step: 1 },
  codeSize: { min: 8, max: 32, step: 1 },
  treeSize: { min: 11, max: 24, step: 1 },
  fontWeight: { min: 100, max: 900, step: 100 },
  lineHeight: { min: 100, max: 200, step: 10 },
} as const;

/** Dark themes saved by earlier versions, as the closest of today's. */
const FORMER_THEMES: Record<string, ThemeChoice> = { graphite: "dark", ink: "midnight", moss: "dark", atom: "ghostty" };

function oneOf<T extends string>(value: unknown, known: readonly T[], otherwise: T): T {
  return known.find((entry) => entry === value) ?? otherwise;
}

function within(value: unknown, key: keyof typeof LIMITS): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_APPEARANCE[key];
  return Math.min(Math.max(value, LIMITS[key].min), LIMITS[key].max);
}

const written = (value: unknown): string => (typeof value === "string" ? value : "");

/** Earlier versions saved a mode (light, dark or system) and which dark theme. */
function savedTheme({ theme, mode, darkTheme }: { theme?: unknown; mode?: unknown; darkTheme?: unknown }): ThemeChoice {
  const former = mode === "dark" ? FORMER_THEMES[String(darkTheme)] : mode;
  return oneOf(theme ?? former, THEME_CHOICES, DEFAULT_APPEARANCE.theme);
}

/** Reads what was saved, which may be missing or edited by hand. */
export function parseAppearance(saved: unknown): Appearance {
  const fields = (typeof saved === "object" && saved !== null ? saved : {}) as Partial<Record<keyof Appearance | "mode" | "darkTheme", unknown>>;
  return {
    theme: savedTheme(fields),
    zoom: within(fields.zoom, "zoom"),
    uiFont: written(fields.uiFont),
    uiSize: within(fields.uiSize, "uiSize"),
    uiWeight: within(fields.uiWeight, "uiWeight"),
    uiBrightness: within(fields.uiBrightness, "uiBrightness"),
    contentSize: within(fields.contentSize, "contentSize"),
    fontFamily: written(fields.fontFamily),
    fontSize: within(fields.fontSize, "fontSize"),
    codeSize: within(fields.codeSize, "codeSize"),
    treeSize: within(fields.treeSize, "treeSize"),
    fontWeight: within(fields.fontWeight, "fontWeight"),
    lineHeight: within(fields.lineHeight, "lineHeight"),
    syntaxTheme: oneOf(fields.syntaxTheme, SYNTAX_THEMES, DEFAULT_APPEARANCE.syntaxTheme),
  };
}
