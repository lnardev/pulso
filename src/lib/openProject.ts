import { useAppStore } from "../store/useAppStore";

/** Makes the folder the active workspace, with a terminal if nothing is open. */
export function openProject(path: string): void {
  useAppStore.getState().addWorkspace(path);
  if (useAppStore.getState().activeTabId === null) useAppStore.getState().addTab();
}
