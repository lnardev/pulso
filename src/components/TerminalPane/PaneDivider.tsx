import type { KeyboardEvent, PointerEvent } from "react";
import type { Divider } from "../../lib/panes";
import { useAppStore } from "../../store/useAppStore";

const STEP = 0.02;
const percent = (share: number): string => `${share * 100}%`;

/** The border between two sides of a split, dragged or moved with the arrows. */
export function PaneDivider({ divider }: { divider: Divider }) {
  const { id, direction, ratio, rect } = divider;
  const beside = direction === "right";
  const resize = (next: number): void => useAppStore.getState().resizePane(id, next);

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const area = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!area) return;
    const at = beside ? (event.clientX - area.left) / area.width : (event.clientY - area.top) / area.height;
    resize((at - (beside ? rect.left : rect.top)) / (beside ? rect.width : rect.height));
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    const step = { [beside ? "ArrowLeft" : "ArrowUp"]: -STEP, [beside ? "ArrowRight" : "ArrowDown"]: STEP }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    resize(ratio + step);
  };

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label="Resize panes"
      aria-orientation={beside ? "vertical" : "horizontal"}
      aria-valuenow={Math.round(ratio * 100)}
      className={`absolute z-10 touch-none bg-border hover:bg-accent focus-visible:bg-accent ${beside ? "w-px cursor-col-resize" : "h-px cursor-row-resize"} after:absolute ${beside ? "after:-inset-x-1 after:inset-y-0" : "after:inset-x-0 after:-inset-y-1"}`}
      style={
        beside
          ? { left: percent(rect.left + rect.width * ratio), top: percent(rect.top), height: percent(rect.height) }
          : { top: percent(rect.top + rect.height * ratio), left: percent(rect.left), width: percent(rect.width) }
      }
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={onPointerMove}
      onKeyDown={onKeyDown}
    />
  );
}
