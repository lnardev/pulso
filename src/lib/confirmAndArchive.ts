import { useAppStore } from "../store/useAppStore";
import { baseName } from "./paths";
import { confirmArchive, confirmClose, confirmCloseUnsaved } from "./tauri";

/** Takes the workspace away, asking first when that would lose typed text or close running terminals. */
async function confirmAndTake(id: string, name: string, confirm: (name: string) => Promise<boolean>, take: (id: string) => void, failure: string): Promise<void> {
  const { tabs, files, drafts } = useAppStore.getState();
  const running = tabs.some((tab) => tab.workspaceId === id && !tab.exited);
  const unsaved = files.filter((file) => file.workspaceId === id && file.path in drafts);
  try {
    if (unsaved.length > 0 && !(await confirmCloseUnsaved(unsaved.length === 1 ? baseName(unsaved[0].path) : `${unsaved.length} files of ${name}`))) return;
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
