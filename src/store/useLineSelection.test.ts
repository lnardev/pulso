import { beforeEach, describe, expect, it } from "vitest";
import { chosenLines, pickKey, useLineSelection } from "./useLineSelection";

const store = () => useLineSelection.getState();
const key = pickKey("/code/api", "a.ts");

describe("useLineSelection", () => {
  beforeEach(() => useLineSelection.setState(useLineSelection.getInitialState()));

  it("starts with every line of a file chosen, and leaves a line out when it is unticked", () => {
    store().show("/code/api", "a.ts", "diff 1", 4);

    store().toggle("/code/api", "a.ts", [1]);

    expect([...store().picks[key].skipped]).toEqual([1]);
    store().toggle("/code/api", "a.ts", [1]);
    expect(store().picks[key].skipped.size).toBe(0);
  });

  it("unticks a whole hunk if all of it is chosen, and ticks it if not", () => {
    store().show("/code/api", "a.ts", "diff 1", 4);
    store().toggle("/code/api", "a.ts", [2]);

    store().toggle("/code/api", "a.ts", [2, 3]);
    expect([...store().picks[key].skipped]).toEqual([]);

    store().toggle("/code/api", "a.ts", [2, 3]);
    expect([...store().picks[key].skipped].sort()).toEqual([2, 3]);
  });

  it("keeps the choice while the diff is the same, and forgets it when the diff changes", () => {
    store().show("/code/api", "a.ts", "diff 1", 4);
    store().toggle("/code/api", "a.ts", [0]);

    store().show("/code/api", "a.ts", "diff 1", 4);
    expect(store().picks[key].skipped.size).toBe(1);

    store().show("/code/api", "a.ts", "diff 2", 5);
    expect(store().picks[key]).toMatchObject({ total: 5, skipped: new Set() });
  });

  it("tells the files with only some of their lines chosen, ready to send", () => {
    store().show("/code/api", "a.ts", "diff a", 2);
    store().show("/code/api", "b.ts", "diff b", 2);
    store().show("/code/api", "c.ts", "diff c", 2);
    store().show("/code/web", "a.ts", "diff w", 2);
    store().toggle("/code/api", "a.ts", [0]);
    store().toggle("/code/api", "b.ts", [0, 1]);
    store().toggle("/code/web", "a.ts", [1]);

    const { partial, none } = chosenLines(store().picks, "/code/api", ["a.ts", "b.ts", "c.ts", "d.ts"]);

    expect(partial).toEqual([{ path: "a.ts", diff: "diff a", skipped: [0] }]);
    expect(none).toEqual(["b.ts"]);
  });

  it("puts back every line of the files named", () => {
    store().show("/code/api", "a.ts", "diff a", 2);
    store().show("/code/api", "b.ts", "diff b", 2);
    store().toggle("/code/api", "a.ts", [0]);
    store().toggle("/code/api", "b.ts", [1]);

    store().restore("/code/api", ["a.ts", "z.ts"]);

    expect(store().picks[pickKey("/code/api", "a.ts")].skipped.size).toBe(0);
    expect(store().picks[pickKey("/code/api", "b.ts")].skipped.size).toBe(1);
  });

  it("forgets what was chosen in a folder, and only there", () => {
    store().show("/code/api", "a.ts", "diff a", 2);
    store().show("/code/web", "a.ts", "diff w", 2);

    store().clear("/code/api");

    expect(Object.keys(store().picks)).toEqual([pickKey("/code/web", "a.ts")]);
  });
});
