import { useEffect } from "react";
import { useAppStore } from "../store/useAppStore";
import type { Direction } from "./panes";
import { isMacOs } from "./platform";

/** On Linux, Ctrl+\ alone belongs to the terminal: it stops the program. */
export const SPLIT_KEYS: Record<Direction, string> = isMacOs ? { right: "⌘\\", down: "⇧⌘\\" } : { right: "Ctrl+⇧+\\", down: "Ctrl+Alt+\\" };

function directionOf(event: KeyboardEvent): Direction | null {
  // By position too: with Shift the key types something else.
  if (event.code !== "Backslash" && event.key !== "\\") return null;
  if (isMacOs) return event.metaKey ? (event.shiftKey ? "down" : "right") : null;
  if (!event.ctrlKey) return null;
  if (event.altKey) return "down";
  return event.shiftKey ? "right" : null;
}

/** Splits the focused pane with a key press. */
export function usePaneShortcuts(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const direction = directionOf(event);
      if (!direction || event.repeat || document.querySelector('[role="dialog"]')) return;
      const { tabs, activeWorkspaceId, splitPane } = useAppStore.getState();
      if (!tabs.some((tab) => tab.workspaceId === activeWorkspaceId)) return;
      // Stopped on the way down, so the terminal does not type it.
      event.preventDefault();
      event.stopPropagation();
      splitPane(direction);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
}
