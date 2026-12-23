import { describe, expect, it } from "vitest";
import { DEFAULT_APPEARANCE, parseAppearance } from "./appearance";

describe("parseAppearance", () => {
  it.each([undefined, null, "dark", 3, []])("takes the defaults for %j", (saved) => {
    expect(parseAppearance(saved)).toEqual(DEFAULT_APPEARANCE);
  });

  it("keeps valid choices", () => {
    const chosen = {
      theme: "nikus",
      zoom: 120,
      uiFont: "Inter",
      uiSize: 15,
      uiWeight: 500,
      uiBrightness: 90,
      contentSize: 18,
      fontFamily: "Maple Mono",
      fontSize: 14,
      codeSize: 11,
      treeSize: 18,
      fontWeight: 500,
      lineHeight: 130,
      syntaxTheme: "nord",
    };
    expect(parseAppearance(chosen)).toEqual(chosen);
  });

  it("replaces what it does not know and keeps numbers within their limits", () => {
    const edited = { theme: "neon", zoom: 9000, uiFont: 3, uiSize: 99, uiWeight: 5000, uiBrightness: 5, contentSize: 1, fontFamily: 12, fontSize: 1, codeSize: 1, treeSize: 99, fontWeight: "bold", lineHeight: Number.NaN, syntaxTheme: "matrix" };
    expect(parseAppearance(edited)).toEqual({ ...DEFAULT_APPEARANCE, zoom: 200, uiSize: 20, uiWeight: 900, uiBrightness: 50, contentSize: 10, fontSize: 8, codeSize: 8, treeSize: 24 });
  });

  it.each([
    [{ mode: "system", darkTheme: "moss" }, "system"],
    [{ mode: "light", darkTheme: "ink" }, "light"],
    [{ mode: "dark", darkTheme: "graphite" }, "dark"],
    [{ mode: "dark", darkTheme: "ink" }, "midnight"],
    [{ mode: "dark", darkTheme: "moss" }, "dark"],
    [{ mode: "dark", darkTheme: "atom" }, "ghostty"],
    [{ mode: "dark" }, "dark"],
    [{ theme: "claude", mode: "light" }, "claude"],
  ])("reads the theme saved as %j as %s", (saved, theme) => {
    expect(parseAppearance(saved).theme).toBe(theme);
  });
});
