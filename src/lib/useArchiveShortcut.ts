import { useEffect } from "react";
import { useAppStore } from "../store/useAppStore";
import { confirmAndArchive } from "./confirmAndArchive";
import { isMacOs } from "./platform";

export const ARCHIVE_KEYS = isMacOs ? "⇧⌘⌫" : "Ctrl+⇧+⌫";

/**
 * A field of the app keeps its editing keys. With a window, a menu or a
 * selection open, the project in front may not be the one being pointed at.
 */
function isTaken(target: EventTarget | null): boolean {
  if (useAppStore.getState().selection || document.querySelector('[role="dialog"], [role="menu"]')) return true;
  // The terminal reads what is typed through a hidden text area, which is not such a field.
  return target instanceof HTMLElement && target.matches("input, textarea, select") && !target.closest(".xterm");
}

function isArchiveKey(event: KeyboardEvent): boolean {
  const command = isMacOs ? event.metaKey : event.ctrlKey;
  return command && event.shiftKey && event.key === "Backspace" && !event.repeat;
}

/** For a menu that prints the keys: while it is open they act on its own project. */
export function useArchiveKeys(archive: (() => void) | null): void {
  useEffect(() => {
    if (!archive) return;
    const onKey = (event: KeyboardEvent): void => {
      if (!isArchiveKey(event)) return;
      event.preventDefault();
      archive();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [archive]);
}

/** Archives the project in front with a key press. */
export function useArchiveShortcut(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!isArchiveKey(event) || isTaken(event.target)) return;
      const { workspaces, activeWorkspaceId } = useAppStore.getState();
      const workspace = workspaces.find((entry) => entry.id === activeWorkspaceId);
      if (!workspace) return;
      // Stopped on the way down, so the terminal does not read it as a deletion.
      event.preventDefault();
      event.stopPropagation();
      void confirmAndArchive(workspace.id, workspace.name);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
}
