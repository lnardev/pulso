import { useAppStore } from "../store/useAppStore";
import { baseName } from "./paths";
import { confirmCloseUnsaved } from "./tauri";

/** Closes the tab of a file, asking first when it holds changes that are not saved. */
export async function confirmAndCloseFile(path: string): Promise<void> {
  const { drafts, closeFile } = useAppStore.getState();
  if (path in drafts && !(await confirmCloseUnsaved(baseName(path)))) return;
  closeFile(path);
}
