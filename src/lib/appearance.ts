export const MODES = ["system", "light", "dark"] as const;
export const DARK_THEMES = ["graphite", "ink", "moss", "atom"] as const;

export const SYNTAX_THEMES = ["github", "catppuccin", "dracula", "tokyo-night", "one", "nord", "gruvbox", "solarized"] as const;

export type SyntaxTheme = (typeof SYNTAX_THEMES)[number];
export type Mode = (typeof MODES)[number];
export type DarkTheme = (typeof DARK_THEMES)[number];

export interface Appearance {
  mode: Mode;
  darkTheme: DarkTheme;
  /** Percentage of the whole window. */
  zoom: number;
  /** Empty for the built-in list of fonts. */
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  /** Percentage of the font's own line height. */
  lineHeight: number;
  /** The colours of code, whatever the app's theme. */
  syntaxTheme: SyntaxTheme;
}

export const DEFAULT_APPEARANCE: Appearance = {
  mode: "dark",
  darkTheme: "graphite",
  zoom: 100,
  fontFamily: "",
  fontSize: 13,
  fontWeight: 400,
  lineHeight: 100,
  syntaxTheme: "github",
};

export const LIMITS = {
  zoom: { min: 50, max: 200, step: 10 },
  fontSize: { min: 8, max: 32, step: 1 },
  fontWeight: { min: 100, max: 900, step: 100 },
  lineHeight: { min: 100, max: 200, step: 10 },
} as const;

function oneOf<T extends string>(value: unknown, known: readonly T[], otherwise: T): T {
  return known.find((entry) => entry === value) ?? otherwise;
}

function within(value: unknown, key: keyof typeof LIMITS): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_APPEARANCE[key];
  return Math.min(Math.max(value, LIMITS[key].min), LIMITS[key].max);
}

/** Reads what was saved, which may be missing or edited by hand. */
export function parseAppearance(saved: unknown): Appearance {
  const fields = (typeof saved === "object" && saved !== null ? saved : {}) as Partial<Record<keyof Appearance, unknown>>;
  return {
    mode: oneOf(fields.mode, MODES, DEFAULT_APPEARANCE.mode),
    darkTheme: oneOf(fields.darkTheme, DARK_THEMES, DEFAULT_APPEARANCE.darkTheme),
    zoom: within(fields.zoom, "zoom"),
    fontFamily: typeof fields.fontFamily === "string" ? fields.fontFamily : DEFAULT_APPEARANCE.fontFamily,
    fontSize: within(fields.fontSize, "fontSize"),
    fontWeight: within(fields.fontWeight, "fontWeight"),
    lineHeight: within(fields.lineHeight, "lineHeight"),
    syntaxTheme: oneOf(fields.syntaxTheme, SYNTAX_THEMES, DEFAULT_APPEARANCE.syntaxTheme),
  };
}
