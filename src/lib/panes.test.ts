import { describe, expect, it } from "vitest";
import { type Layout, paneIds, place, removePane, resizeSplit, splitPane } from "./panes";

const one: Layout = { pane: "a" };
const two = splitPane(one, "a", "b", "right");
const three = splitPane(two, "b", "c", "down");
const rects = (layout: Layout) => Object.fromEntries(place(layout).panes.map(({ id, rect }) => [id, rect]));

describe("panes", () => {
  it("splits the chosen pane, to the right or downwards", () => {
    expect(paneIds(three)).toEqual(["a", "b", "c"]);
    expect(rects(three)).toEqual({
      a: { left: 0, top: 0, width: 0.5, height: 1 },
      b: { left: 0.5, top: 0, width: 0.5, height: 0.5 },
      c: { left: 0.5, top: 0.5, width: 0.5, height: 0.5 },
    });
  });

  it("gives the space of a removed pane to its neighbour", () => {
    expect(rects(removePane(three, "a") as Layout)).toEqual({
      b: { left: 0, top: 0, width: 1, height: 0.5 },
      c: { left: 0, top: 0.5, width: 1, height: 0.5 },
    });
    expect(removePane(one, "a")).toBeNull();
  });

  it.each([
    [0.25, 0.25],
    [0, 0.15],
    [1, 0.85],
  ])("moves a border to %s, keeping both sides usable", (asked, width) => {
    const [divider] = place(two).dividers;
    expect(rects(resizeSplit(two, divider.id, asked)).a.width).toBeCloseTo(width);
  });
});
