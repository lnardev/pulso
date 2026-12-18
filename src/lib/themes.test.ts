import { describe, expect, it } from "vitest";
import { DEFAULT_APPEARANCE } from "./appearance";
import { applyTheme, terminalOptions, THEMES, themeFor } from "./themes";

const variable = (name: string) => document.documentElement.style.getPropertyValue(name);

describe("themes", () => {
  it.each([
    ["dark", false, "ink"],
    ["light", true, "paper"],
    ["system", true, "ink"],
    ["system", false, "paper"],
  ] as const)("in %s mode with a dark system: %s, shows %s", (mode, systemDark, expected) => {
    expect(themeFor({ ...DEFAULT_APPEARANCE, mode, darkTheme: "ink" }, systemDark)).toBe(THEMES[expected]);
  });

  it("colours the window, and leaves nothing of the light theme behind", () => {
    applyTheme(THEMES.paper);
    expect(variable("--color-bg")).toBe("#ffffff");
    expect(variable("--color-red-400")).not.toBe("");
    expect(document.documentElement.style.colorScheme).toBe("light");

    applyTheme(THEMES.atom);
    expect(variable("--color-bg")).toBe("#282c34");
    expect(variable("--color-red-400")).toBe("");
    expect(document.documentElement.style.colorScheme).toBe("dark");
  });

  it("gives the terminal the chosen font and the theme's colours", () => {
    const options = terminalOptions({ ...DEFAULT_APPEARANCE, fontFamily: ' Maple "Mono" ', fontSize: 15, fontWeight: 500, lineHeight: 130 }, THEMES.paper);

    expect(options).toMatchObject({ fontSize: 15, fontWeight: 500, fontWeightBold: 700, lineHeight: 1.3, theme: THEMES.paper.terminal });
    expect(options.fontFamily).toMatch(/^"Maple Mono", "JetBrainsMono Nerd Font"/);
    expect(terminalOptions(DEFAULT_APPEARANCE, THEMES.graphite).fontFamily).toMatch(/^"JetBrainsMono Nerd Font"/);
    expect(terminalOptions({ ...DEFAULT_APPEARANCE, fontWeight: 800 }, THEMES.graphite).fontWeightBold).toBe(900);
  });
});
