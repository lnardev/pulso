import type { ReactNode } from "react";

/**
 * What an open folder holds, one step in, with a guide line down the middle of
 * the arrow of that folder. `arrow` is that middle, in pixels from the left edge.
 */
export function Indent({ arrow, children }: { arrow: number; children: ReactNode }) {
  return (
    <div className="relative pl-4">
      <span data-guide aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-border" style={{ left: arrow }} />
      {children}
    </div>
  );
}
