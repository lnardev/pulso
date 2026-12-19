import type { FontWeight, ITerminalOptions, ITheme } from "@xterm/xterm";
import type { Appearance, DarkTheme } from "./appearance";

const FONT_FAMILY =
  '"JetBrainsMono Nerd Font", "FiraCode Nerd Font", "Hack Nerd Font", "MesloLGS NF", ui-monospace, "SF Mono", Menlo, "DejaVu Sans Mono", monospace';

export type ThemeId = DarkTheme | "paper";

interface Palette {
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

function dark(id: DarkTheme, name: string, colors: Palette, ansi: ITheme = {}): Theme {
  const terminal = { background: colors.bg, foreground: colors.fg, ...ansi };
  return { id, name, light: false, colors, terminal };
}

const PAPER: Palette = { bg: "#ffffff", surface: "#f4f4f5", border: "#e4e4e7", hover: "#e8e8ec", fg: "#1f2328", muted: "#57606a", accent: "#0969da" };

export const THEMES: Record<ThemeId, Theme> = {
  graphite: dark("graphite", "Graphite", { bg: "#16181d", surface: "#121420", border: "#262b33", hover: "#222632", fg: "#e6e8ee", muted: "#9aa1ad", accent: "#6ea8fe" }),
  ink: dark("ink", "Ink", { bg: "#0f1420", surface: "#0b0f19", border: "#1e2638", hover: "#19213a", fg: "#e3e8f4", muted: "#8e99b3", accent: "#7aa2f7" }),
  moss: dark("moss", "Moss", { bg: "#161b17", surface: "#111512", border: "#27302a", hover: "#202922", fg: "#e4ebe4", muted: "#96a599", accent: "#8fbf7f" }),
  atom: dark(
    "atom",
    "Atom One Dark",
    { bg: "#282c34", surface: "#21252b", border: "#3a3f4b", hover: "#2c313a", fg: "#d7dae0", muted: "#9da5b4", accent: "#61afef" },
    {
      black: "#3f4451", red: "#e06c75", green: "#98c379", yellow: "#e5c07b", blue: "#61afef", magenta: "#c678dd", cyan: "#56b6c2", white: "#abb2bf",
      brightBlack: "#5c6370", brightRed: "#e06c75", brightGreen: "#98c379", brightYellow: "#e5c07b", brightBlue: "#61afef", brightMagenta: "#c678dd", brightCyan: "#56b6c2", brightWhite: "#ffffff",
    },
  ),
  paper: {
    id: "paper",
    name: "Paper",
    light: true,
    colors: PAPER,
    // The default terminal colours are unreadable on white.
    terminal: {
      background: PAPER.bg, foreground: PAPER.fg, cursor: PAPER.fg, cursorAccent: PAPER.bg, selectionBackground: "#b6d6fd",
      black: "#1f2328", red: "#cf222e", green: "#116329", yellow: "#7d4e00", blue: "#0550ae", magenta: "#6639ba", cyan: "#1b6b6f", white: "#6e7781",
      brightBlack: "#57606a", brightRed: "#a40e26", brightGreen: "#1a7f37", brightYellow: "#633c01", brightBlue: "#0969da", brightMagenta: "#8250df", brightCyan: "#0f5e62", brightWhite: "#424a53",
    },
  },
};

/** The status colours are chosen for dark backgrounds; these replace them on a light one. */
const ON_LIGHT: Record<string, string> = {
  "--color-red-300": "#a40e26",
  "--color-red-400": "#cf222e",
  "--color-red-950": "#ffebe9",
  "--color-green-300": "#116329",
  "--color-green-400": "#1a7f37",
  "--color-green-950": "#dafbe1",
  "--color-amber-400": "#9a6700",
  "--color-icon-blue": "#0969da",
  "--color-icon-green": "#1a7f37",
  "--color-icon-orange": "#bc4c00",
  "--color-icon-purple": "#8250df",
  "--color-icon-red": "#cf222e",
  "--color-icon-yellow": "#9a6700",
};

export function themeFor(appearance: Appearance, systemDark: boolean): Theme {
  const light = appearance.mode === "light" || (appearance.mode === "system" && !systemDark);
  return light ? THEMES.paper : THEMES[appearance.darkTheme];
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

export function terminalOptions(appearance: Appearance, theme: Theme): ITerminalOptions {
  const chosen = appearance.fontFamily.replace(/["\\]/g, "").trim();
  return {
    fontFamily: chosen ? `"${chosen}", ${FONT_FAMILY}` : FONT_FAMILY,
    fontSize: appearance.fontSize,
    fontWeight: appearance.fontWeight as FontWeight,
    fontWeightBold: Math.min(Math.max(700, appearance.fontWeight + 200), 900) as FontWeight,
    lineHeight: appearance.lineHeight / 100,
    theme: theme.terminal,
  };
}
