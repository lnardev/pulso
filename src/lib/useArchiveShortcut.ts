import { useEffect } from "react";
import { useAppStore } from "../store/useAppStore";
import { confirmAndArchive } from "./confirmAndArchive";
import { isMacOs } from "./platform";

export const ARCHIVE_KEYS = isMacOs ? "⇧⌘⌫" : "Ctrl+⇧+⌫";

/** A field of the app keeps its editing keys, and an open window the keyboard. */
function isTaken(target: EventTarget | null): boolean {
  if (document.querySelector('[role="dialog"]')) return true;
  // The terminal reads what is typed through a hidden text area, which is not such a field.
  return target instanceof HTMLElement && target.matches("input, textarea, select") && !target.closest(".xterm");
}

function isArchiveKey(event: KeyboardEvent): boolean {
  const command = isMacOs ? event.metaKey : event.ctrlKey;
  return command && event.shiftKey && event.key === "Backspace" && !event.repeat;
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
