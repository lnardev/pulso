/** How the centre area is divided: a tree of splits with a pane at each leaf. */
export type Direction = "right" | "down";

export interface Split {
  id: string;
  direction: Direction;
  /** The share of the first side. */
  ratio: number;
  first: Layout;
  second: Layout;
}

export type Layout = { pane: string } | Split;

/** In fractions of the whole area. */
export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Divider {
  id: string;
  direction: Direction;
  ratio: number;
  /** The area the split divides. */
  rect: Rect;
}

const MIN_SHARE = 0.15;
// Code and diffs need more width than a shell.
const LEFT_SHARE = 0.3;
const WHOLE: Rect = { left: 0, top: 0, width: 1, height: 1 };

export const paneIds = (layout: Layout): string[] => ("pane" in layout ? [layout.pane] : [...paneIds(layout.first), ...paneIds(layout.second)]);

/** Puts `added` to the right of `pane`, or below it. */
export function splitPane(layout: Layout, pane: string, added: string, direction: Direction): Layout {
  if (!("pane" in layout)) {
    return { ...layout, first: splitPane(layout.first, pane, added, direction), second: splitPane(layout.second, pane, added, direction) };
  }
  if (layout.pane !== pane) return layout;
  return { id: added, direction, ratio: 0.5, first: layout, second: { pane: added } };
}

/** Puts `added` at one side of the whole area; the left side starts as the narrower one. */
export function beside(layout: Layout, added: string, side: "left" | "right"): Layout {
  const leaf = { pane: added };
  const [first, second] = side === "left" ? [leaf, layout] : [layout, leaf];
  return { id: added, direction: "right", ratio: LEFT_SHARE, first, second };
}

/** Puts `added` on top of `pane`, with the larger part of its height. */
export function above(layout: Layout, pane: string, added: string): Layout {
  if (!("pane" in layout)) return { ...layout, first: above(layout.first, pane, added), second: above(layout.second, pane, added) };
  if (layout.pane !== pane) return layout;
  return { id: added, direction: "down", ratio: 1 - LEFT_SHARE, first: { pane: added }, second: layout };
}

/** The highest of the panes furthest to the right, unless it reaches the left edge. */
export function rightPane(layout: Layout): string | undefined {
  const [found] = place(layout).panes.sort((a, b) => b.rect.left - a.rect.left || a.rect.top - b.rect.top);
  return found.rect.left > 0 ? found.id : undefined;
}

/** `null` when nothing is left. */
export function removePane(layout: Layout, pane: string): Layout | null {
  if ("pane" in layout) return layout.pane === pane ? null : layout;
  const first = removePane(layout.first, pane);
  const second = removePane(layout.second, pane);
  if (first && second) return { ...layout, first, second };
  return first ?? second;
}

export function resizeSplit(layout: Layout, id: string, ratio: number): Layout {
  if ("pane" in layout) return layout;
  if (layout.id === id) return { ...layout, ratio: Math.min(1 - MIN_SHARE, Math.max(MIN_SHARE, ratio)) };
  return { ...layout, first: resizeSplit(layout.first, id, ratio), second: resizeSplit(layout.second, id, ratio) };
}

function halves({ direction, ratio }: Split, rect: Rect): [Rect, Rect] {
  if (direction === "right") {
    const width = rect.width * ratio;
    return [{ ...rect, width }, { ...rect, left: rect.left + width, width: rect.width - width }];
  }
  const height = rect.height * ratio;
  return [{ ...rect, height }, { ...rect, top: rect.top + height, height: rect.height - height }];
}

/** Where every pane and every border goes. */
export function place(layout: Layout, rect: Rect = WHOLE): { panes: { id: string; rect: Rect }[]; dividers: Divider[] } {
  if ("pane" in layout) return { panes: [{ id: layout.pane, rect }], dividers: [] };
  const [firstRect, secondRect] = halves(layout, rect);
  const first = place(layout.first, firstRect);
  const second = place(layout.second, secondRect);
  const { id, direction, ratio } = layout;
  return { panes: [...first.panes, ...second.panes], dividers: [{ id, direction, ratio, rect }, ...first.dividers, ...second.dividers] };
}
