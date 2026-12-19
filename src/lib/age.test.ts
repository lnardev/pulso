import { describe, expect, it } from "vitest";
import { age } from "./age";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe("age", () => {
  it.each([
    [0, "now"],
    [MINUTE - 1, "now"],
    [MINUTE, "1m"],
    [HOUR - 1, "59m"],
    [HOUR, "1h"],
    [24 * HOUR - 1, "23h"],
    [24 * HOUR, "1d"],
    [49 * HOUR, "2d"],
    // The clock of the computer can be set back.
    [-HOUR, "now"],
  ])("writes %i ms as %s", (elapsed, written) => {
    expect(age(1_000_000_000, 1_000_000_000 + elapsed)).toBe(written);
  });
});
