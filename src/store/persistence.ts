import { configLoad, configSave } from "../lib/tauri";
import { useAppStore } from "./useAppStore";

/**
 * Loads the saved configuration, then writes every later change back. If it
 * cannot be loaded nothing is written, so a damaged file is not replaced.
 */
export async function startConfigSync(): Promise<() => void> {
  const { applyConfig, setNotice } = useAppStore.getState();
  try {
    applyConfig(await configLoad());
  } catch (error) {
    setNotice(`Settings could not be loaded, so changes will not be saved. ${String(error)}`);
    return () => {};
  }
  return useAppStore.subscribe((state, previous) => {
    const saved = ["workspaces", "ide", "shell", "appearance", "preferences", "machines"] as const;
    if (saved.every((key) => state[key] === previous[key])) return;
    const { workspaces, ide, shell, appearance, preferences, machines } = state;
    configSave({ workspaces, ide, shell, appearance, preferences, machines }).catch((error: unknown) => {
      setNotice(`Settings could not be saved. ${String(error)}`);
    });
  });
}

/** Opens a terminal in the first workspace, or in the Home group without one. */
export function openFirstSession(): void {
  const { workspaces } = useAppStore.getState();
  // Not `selectWorkspace`: nobody chose it, so it stays marked as unread.
  useAppStore.setState({ activeWorkspaceId: workspaces.find((workspace) => !workspace.archived)?.id ?? null });
  useAppStore.getState().addTab();
}
