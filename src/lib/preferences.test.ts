import { describe, expect, it } from "vitest";
import { DEFAULT_PREFERENCES, parsePreferences } from "./preferences";

describe("parsePreferences", () => {
  it.each([undefined, null, "x", []])("takes the defaults for %j", (saved) => {
    expect(parsePreferences(saved)).toEqual(DEFAULT_PREFERENCES);
  });

  it("keeps valid choices and replaces the rest", () => {
    expect(parsePreferences({ optionKey: "right", playSounds: false })).toEqual({ optionKey: "right", playSounds: false });
    expect(parsePreferences({ optionKey: "both", playSounds: "no" })).toEqual(DEFAULT_PREFERENCES);
  });
});
