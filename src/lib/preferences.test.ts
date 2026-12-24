import { describe, expect, it } from "vitest";
import { DEFAULT_PREFERENCES, parsePreferences } from "./preferences";

describe("parsePreferences", () => {
  it.each([undefined, null, "x", []])("takes the defaults for %j", (saved) => {
    expect(parsePreferences(saved)).toEqual(DEFAULT_PREFERENCES);
  });

  it("keeps valid choices and replaces the rest", () => {
    const chosen = { optionKey: "right", playSounds: false, filesInPulso: false, foldedSections: [] };
    expect(parsePreferences(chosen)).toEqual(chosen);
    expect(parsePreferences({ optionKey: "both", playSounds: "no", filesInPulso: 0 })).toEqual(DEFAULT_PREFERENCES);
  });
});
