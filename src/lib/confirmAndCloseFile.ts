import { useAppStore } from "../store/useAppStore";
import { baseName } from "./paths";
import { confirmCloseUnsaved } from "./tauri";

/** Closes the tab of a file, asking first when it holds changes that are not saved. */
export async function confirmAndCloseFile(path: string): Promise<void> {
  const { unsaved, closeFile } = useAppStore.getState();
  if (unsaved.includes(path) && !(await confirmCloseUnsaved(baseName(path)))) return;
  closeFile(path);
}
