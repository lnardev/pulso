import { describe, expect, it } from "vitest";
import { DEFAULT_APPEARANCE, THEME_CHOICES, type ThemeChoice } from "./appearance";
import { applyTheme, applyType, terminalOptions, THEMES, themeFor, type ThemeId } from "./themes";

const variable = (name: string) => document.documentElement.style.getPropertyValue(name);

/** Relative luminance, as WCAG defines it. */
function luminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5]
    .map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
    .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(one: string, other: string): number {
  const [high, low] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

describe("themes", () => {
  it("offers the themes of the settings window, in order", () => {
    const names = THEME_CHOICES.filter((choice): choice is ThemeId => choice !== "system").map((id) => THEMES[id].name);
    expect(names).toEqual(["Light", "Dark", "Zinc", "Midnight", "Claude", "Ghostty", "Nikus", "Pure black"]);
  });

  it.each(Object.values(THEMES))("$name keeps its text, muted text and accent readable", ({ colors }) => {
    for (const background of [colors.bg, colors.surface]) {
      for (const ink of [colors.fg, colors.muted, colors.accent]) expect(contrast(ink, background)).toBeGreaterThanOrEqual(4.5);
    }
  });

  // Pure black stays flat: its windows are told apart by their border.
  it.each(Object.values(THEMES).filter(({ light, id }) => !light && id !== "black"))("$name shows its windows a little lighter than the background", ({ colors }) => {
    expect(luminance(colors.surface)).toBeGreaterThan(luminance(colors.bg));
    expect(contrast(colors.surface, colors.bg)).toBeLessThan(1.2);
  });

  it.each([
    ["claude", false, "claude"],
    ["light", true, "light"],
    ["system", true, "dark"],
    ["system", false, "light"],
  ] as const satisfies ReadonlyArray<readonly [ThemeChoice, boolean, ThemeId]>)("choosing %s with a dark system %s shows %s", (theme, systemDark, expected) => {
    expect(themeFor({ ...DEFAULT_APPEARANCE, theme }, systemDark)).toBe(THEMES[expected]);
  });

  it.each(["--color-amber-300", "--color-violet-300"])("darkens %s, which labels use, on the light theme", (name) => {
    applyTheme(THEMES.light);
    expect(document.documentElement.style.getPropertyValue(name)).not.toBe("");
  });

  it("colours the window, and leaves nothing of the light theme behind", () => {
    applyTheme(THEMES.light);
    expect(variable("--color-bg")).toBe("#ffffff");
    expect(variable("--color-red-400")).not.toBe("");
    expect(document.documentElement.style.colorScheme).toBe("light");

    applyTheme(THEMES.ghostty);
    expect(variable("--color-bg")).toBe("#282c34");
    expect(variable("--color-red-400")).toBe("");
    expect(document.documentElement.style.colorScheme).toBe("dark");
  });

  it("names and sizes the fonts of the interface, the content and the code", () => {
    applyType({ ...DEFAULT_APPEARANCE, uiFont: ' In"ter ', uiSize: 16, contentSize: 18, fontFamily: "Cascadia Code", fontSize: 15, codeSize: 11, treeSize: 17 });
    expect(variable("--ui-font")).toBe('"Inter"');
    expect(["--text-xs", "--text-sm", "--text-base"].map(variable)).toEqual(["14px", "16px", "18px"]);
    expect(["--content-size", "--code-size", "--tree-size"].map(variable)).toEqual(["18px", "11px", "17px"]);
    expect(variable("--font-mono")).toMatch(/^"Cascadia Code", /);

    applyType(DEFAULT_APPEARANCE);
    expect([variable("--ui-font"), variable("--font-mono")]).toEqual(["", ""]);
    expect(variable("--text-sm")).toBe("14px");
  });

  it("weighs the text of the interface as chosen", () => {
    applyType({ ...DEFAULT_APPEARANCE, uiWeight: 500 });
    expect(variable("--ui-weight")).toBe("500");

    applyType(DEFAULT_APPEARANCE);
    expect(variable("--ui-weight")).toBe("300");
  });

  it("dims the text of the interface as chosen", () => {
    applyType({ ...DEFAULT_APPEARANCE, uiBrightness: 100 });
    expect(variable("--ui-brightness")).toBe("100%");

    applyType(DEFAULT_APPEARANCE);
    expect(variable("--ui-brightness")).toBe("85%");
  });

  it("gives the terminal the chosen font and the theme's colours", () => {
    const options = terminalOptions({ ...DEFAULT_APPEARANCE, fontFamily: ' Maple "Mono" ', fontSize: 15, fontWeight: 500, lineHeight: 130 }, THEMES.light);

    expect(options).toMatchObject({ fontSize: 15, fontWeight: 500, fontWeightBold: 700, lineHeight: 1.3, theme: THEMES.light.terminal });
    expect(options.fontFamily).toMatch(/^"Maple Mono", "JetBrainsMono Nerd Font"/);
    expect(terminalOptions(DEFAULT_APPEARANCE, THEMES.dark).fontFamily).toMatch(/^"JetBrainsMono Nerd Font"/);
    expect(terminalOptions({ ...DEFAULT_APPEARANCE, fontWeight: 800 }, THEMES.dark).fontWeightBold).toBe(900);
  });
});
