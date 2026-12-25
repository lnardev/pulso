import { useEffect } from "react";
import { useAppStore } from "../store/useAppStore";
import { isMacOs } from "./platform";
import { inSidebarOrder } from "./workspaceOrder";

/** ⌘ alone on macOS; elsewhere Ctrl, with Shift for the letters the shell keeps with Ctrl alone. */
function commandOf(event: KeyboardEvent): (() => void) | null {
  const command = isMacOs ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!command || event.altKey) return null;
  const store = useAppStore.getState();
  // By position: with Shift or another layout the number row types something else.
  const number = /^Digit([1-9])$/.exec(event.code)?.[1];
  if (number) {
    const workspace = event.shiftKey ? undefined : inSidebarOrder(store.workspaces)[Number(number) - 1];
    return workspace ? () => store.selectWorkspace(workspace.id) : null;
  }
  if (event.shiftKey === isMacOs) return null;
  const letter = event.key.toLowerCase();
  if (letter === "t") return store.addTab;
  // Only a workspace of this computer has files to look through.
  if (letter === "p" && store.workspaces.some((workspace) => workspace.id === store.activeWorkspaceId)) return store.wantFileSearch;
  return null;
}

/** Opens tabs, looks for files and changes of workspace with a key press. */
export function useAppShortcuts(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      const run = commandOf(event);
      if (!run) return;
      // Stopped on the way down, so the terminal does not type it.
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) run();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
}
