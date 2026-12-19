import { useAppStore } from "../store/useAppStore";

/** Puts the text on the clipboard, saying so when it cannot. */
export function copy(text: string): void {
  navigator.clipboard.writeText(text).catch((error: unknown) => {
    useAppStore.getState().setNotice(`Could not copy. ${String(error)}`);
  });
}
