import { describe, expect, it } from "vitest";
import { DEFAULT_APPEARANCE, parseAppearance } from "./appearance";

describe("parseAppearance", () => {
  it.each([undefined, null, "dark", 3, []])("takes the defaults for %j", (saved) => {
    expect(parseAppearance(saved)).toEqual(DEFAULT_APPEARANCE);
  });

  it("keeps valid choices", () => {
    const chosen = { mode: "system", darkTheme: "moss", zoom: 120, fontFamily: "Maple Mono", fontSize: 14, fontWeight: 500, lineHeight: 130, syntaxTheme: "nord" };
    expect(parseAppearance(chosen)).toEqual(chosen);
  });

  it("replaces what it does not know and keeps numbers within their limits", () => {
    const edited = { mode: "neon", darkTheme: 7, zoom: 9000, fontFamily: 12, fontSize: 1, fontWeight: "bold", lineHeight: Number.NaN, syntaxTheme: "matrix" };
    expect(parseAppearance(edited)).toEqual({ ...DEFAULT_APPEARANCE, zoom: 200, fontSize: 8 });
  });
});
