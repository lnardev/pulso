import type { FontWeight, ITerminalOptions, ITheme } from "@xterm/xterm";
import type { Appearance, ThemeChoice } from "./appearance";

const FONT_FAMILY =
  '"JetBrainsMono Nerd Font", "FiraCode Nerd Font", "Hack Nerd Font", "MesloLGS NF", ui-monospace, "SF Mono", Menlo, "DejaVu Sans Mono", monospace';

export type ThemeId = Exclude<ThemeChoice, "system">;

export interface Palette {
  bg: string;
  surface: string;
  border: string;
  hover: string;
  fg: string;
  muted: string;
  accent: string;
}

export interface Theme {
  id: ThemeId;
  name: string;
  light: boolean;
  colors: Palette;
  terminal: ITheme;
}

function dark(id: ThemeId, name: string, colors: Palette, ansi: ITheme = {}): Theme {
  const terminal = { background: colors.bg, foreground: colors.fg, ...ansi };
  return { id, name, light: false, colors, terminal };
}

const PAPER: Palette = { bg: "#ffffff", surface: "#f4f4f5", border: "#e4e4e7", hover: "#e8e8ec", fg: "#1a1a1e", muted: "#57606a", accent: "#00744c" };

/** Ghostty's own colours are those of One Dark. */
const ONE_DARK: ITheme = {
  black: "#3f4451", red: "#e06c75", green: "#98c379", yellow: "#e5c07b", blue: "#61afef", magenta: "#c678dd", cyan: "#56b6c2", white: "#abb2bf",
  brightBlack: "#5c6370", brightRed: "#e06c75", brightGreen: "#98c379", brightYellow: "#e5c07b", brightBlue: "#61afef", brightMagenta: "#c678dd", brightCyan: "#56b6c2", brightWhite: "#ffffff",
};

export const THEMES: Record<ThemeId, Theme> = {
  light: {
    id: "light",
    name: "Light",
    light: true,
    colors: PAPER,
    // The default terminal colours are unreadable on white.
    terminal: {
      background: PAPER.bg, foreground: PAPER.fg, cursor: PAPER.fg, cursorAccent: PAPER.bg, selectionBackground: "#b6d6fd",
      black: "#1f2328", red: "#cf222e", green: "#116329", yellow: "#7d4e00", blue: "#0550ae", magenta: "#6639ba", cyan: "#1b6b6f", white: "#6e7781",
      brightBlack: "#57606a", brightRed: "#a40e26", brightGreen: "#1a7f37", brightYellow: "#633c01", brightBlue: "#0969da", brightMagenta: "#8250df", brightCyan: "#0f5e62", brightWhite: "#424a53",
    },
  },
  dark: dark("dark", "Dark", { bg: "#181b1a", surface: "#1c1f1e", border: "#2a2f2d", hover: "#232826", fg: "#ebeeed", muted: "#9aa3a0", accent: "#10a56f" }),
  zinc: dark("zinc", "Zinc", { bg: "#18181b", surface: "#1c1c1f", border: "#2c2c31", hover: "#27272a", fg: "#f4f4f5", muted: "#a1a1aa", accent: "#e4e4e7" }),
  midnight: dark("midnight", "Midnight", { bg: "#161820", surface: "#1a1c24", border: "#262a37", hover: "#222636", fg: "#e8eaf2", muted: "#969cb0", accent: "#4b8fe8" }),
  claude: dark("claude", "Claude", { bg: "#222222", surface: "#262626", border: "#2d2d2d", hover: "#2f2f2f", fg: "#dad7cb", muted: "#928e85", accent: "#e1775c" }),
  ghostty: dark("ghostty", "Ghostty", { bg: "#282c34", surface: "#2c3038", border: "#3a404b", hover: "#313743", fg: "#e6e9ef", muted: "#a0a8b7", accent: "#61afef" }, ONE_DARK),
  nikus: dark("nikus", "Nikus", { bg: "#222222", surface: "#262626", border: "#36332d", hover: "#2f2d29", fg: "#dbd7cc", muted: "#a09b8f", accent: "#e4cd87" }),
  black: dark("black", "Pure black", { bg: "#000000", surface: "#000000", border: "#222222", hover: "#171717", fg: "#ededed", muted: "#949494", accent: "#10a56f" }),
};

/** The status colours are chosen for dark backgrounds; these replace them on a light one. */
const ON_LIGHT: Record<string, string> = {
  "--color-red-300": "#a40e26",
  "--color-red-400": "#cf222e",
  "--color-red-950": "#ffebe9",
  "--color-green-300": "#116329",
  "--color-green-400": "#1a7f37",
  "--color-green-950": "#dafbe1",
  "--color-amber-300": "#7d4e00",
  "--color-amber-400": "#9a6700",
  "--color-violet-300": "#6639ba",
  "--color-icon-blue": "#0969da",
  "--color-icon-green": "#1a7f37",
  "--color-icon-orange": "#bc4c00",
  "--color-icon-purple": "#8250df",
  "--color-icon-red": "#cf222e",
  "--color-icon-yellow": "#9a6700",
};

export function themeFor(appearance: Appearance, systemDark: boolean): Theme {
  if (appearance.theme !== "system") return THEMES[appearance.theme];
  return systemDark ? THEMES.dark : THEMES.light;
}

export function applyTheme(theme: Theme): void {
  const { style } = document.documentElement;
  for (const [name, color] of Object.entries(theme.colors)) style.setProperty(`--color-${name}`, color);
  for (const [name, color] of Object.entries(ON_LIGHT)) {
    if (theme.light) style.setProperty(name, color);
    else style.removeProperty(name);
  }
  style.colorScheme = theme.light ? "light" : "dark";
}

/** A family name as CSS writes it, without what could close the quotes; `null` when empty. */
function quoted(name: string): string | null {
  const clean = name.replace(/["\\]/g, "").trim();
  return clean ? `"${clean}"` : null;
}

/** Applies the fonts, weight and sizes of the interface, the rendered text and the code. */
export function applyType({ uiFont, uiSize, uiWeight, uiBrightness, contentSize, fontFamily, codeSize, treeSize }: Appearance): void {
  const code = quoted(fontFamily);
  const variables: Record<string, string | null> = {
    "--ui-font": quoted(uiFont),
    "--ui-weight": String(uiWeight),
    "--ui-brightness": `${uiBrightness}%`,
    "--font-mono": code && `${code}, ui-monospace, Menlo, monospace`,
    "--text-xs": `${uiSize - 2}px`,
    "--text-sm": `${uiSize}px`,
    "--text-base": `${uiSize + 2}px`,
    "--content-size": `${contentSize}px`,
    "--code-size": `${codeSize}px`,
    "--tree-size": `${treeSize}px`,
  };
  const { style } = document.documentElement;
  for (const [name, value] of Object.entries(variables)) {
    if (value) style.setProperty(name, value);
    else style.removeProperty(name);
  }
}

export function terminalOptions(appearance: Appearance, theme: Theme): ITerminalOptions {
  const chosen = quoted(appearance.fontFamily);
  return {
    fontFamily: chosen ? `${chosen}, ${FONT_FAMILY}` : FONT_FAMILY,
    fontSize: appearance.fontSize,
    fontWeight: appearance.fontWeight as FontWeight,
    fontWeightBold: Math.min(Math.max(700, appearance.fontWeight + 200), 900) as FontWeight,
    lineHeight: appearance.lineHeight / 100,
    theme: theme.terminal,
  };
}
