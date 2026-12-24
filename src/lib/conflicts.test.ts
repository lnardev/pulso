import { describe, expect, it } from "vitest";
import { findConflicts } from "./conflicts";

const find = (text: string) => findConflicts(text.split("\n"));

describe("findConflicts", () => {
  it("tells where each side of each conflict is, counting lines from 1", () => {
    const text = "a\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> other\nb\n<<<<<<< HEAD\n=======\nnew\n>>>>>>> other";

    expect(find(text)).toEqual([
      { start: 2, base: null, middle: 4, end: 6 },
      { start: 8, base: null, middle: 9, end: 11 },
    ]);
  });

  it("finds the common ancestor that the diff3 style adds", () => {
    expect(find("<<<<<<< HEAD\nours\n||||||| base\nold\n=======\ntheirs\n>>>>>>> other")).toEqual([{ start: 1, base: 3, middle: 5, end: 7 }]);
  });

  it.each(["=======\n>>>>>>> other", "<<<<<<< HEAD\nours", "<<<<<<< HEAD\nours\n>>>>>>> other", "Title\n=======\ntext"])("takes %j for no conflict", (text) => {
    expect(find(text)).toEqual([]);
  });
});
