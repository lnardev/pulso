import { useAppStore } from "../store/useAppStore";
import { confirmArchive, confirmClose } from "./tauri";

/** Takes the workspace away, asking first when that would close running terminals. */
async function confirmAndTake(id: string, name: string, confirm: (name: string) => Promise<boolean>, take: (id: string) => void, failure: string): Promise<void> {
  const running = useAppStore.getState().tabs.some((tab) => tab.workspaceId === id && !tab.exited);
  try {
    if (running && !(await confirm(name))) return;
    take(id);
  } catch (error) {
    useAppStore.getState().setNotice(`${failure} ${name}. ${String(error)}`);
  }
}

export const confirmAndArchive = (id: string, name: string): Promise<void> =>
  confirmAndTake(id, name, confirmArchive, useAppStore.getState().archiveWorkspace, "Could not archive");

export const confirmAndClose = (id: string, name: string): Promise<void> =>
  confirmAndTake(id, name, confirmClose, useAppStore.getState().removeWorkspace, "Could not close");
