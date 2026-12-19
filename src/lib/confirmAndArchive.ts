import { useAppStore } from "../store/useAppStore";
import { confirmArchive } from "./tauri";

/** Archives the workspace, asking first when that would close running terminals. */
export async function confirmAndArchive(id: string, name: string): Promise<void> {
  const running = useAppStore.getState().tabs.some((tab) => tab.workspaceId === id && !tab.exited);
  try {
    if (running && !(await confirmArchive(name))) return;
    useAppStore.getState().archiveWorkspace(id);
  } catch (error) {
    useAppStore.getState().setNotice(`Could not archive ${name}. ${String(error)}`);
  }
}
