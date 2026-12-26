import { useAppStore } from "../store/useAppStore";

/** Makes the folder the active workspace, with a terminal if nothing is open. */
export function openProject(path: string): void {
  useAppStore.getState().addWorkspace(path);
  if (useAppStore.getState().activeTabId === null) useAppStore.getState().addTab();
}

/** Opens a worktree, under its project when it has one, with a terminal that runs `command`. */
export function openWorktree(path: string, worktreeOf?: string, command?: string): void {
  useAppStore.getState().addWorkspace(path, worktreeOf);
  if (command !== undefined) useAppStore.getState().addCommandTab(command);
  else if (useAppStore.getState().activeTabId === null) useAppStore.getState().addTab();
}
