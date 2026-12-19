import { useAppStore } from "../store/useAppStore";
import type { OptionKey } from "./preferences";
import { keyboardLayout } from "./tauri";

export const isMac = (): boolean => navigator.userAgent.includes("Mac");

export const isUsLayout = (layout: string | null): boolean => layout === "com.apple.keylayout.US" || layout === "com.apple.keylayout.ABC";

function actsAsAlt(choice: OptionKey, usLayout: boolean, held: ReadonlySet<string>): boolean {
  if (choice === "left") return held.has("AltLeft");
  if (choice === "right") return held.has("AltRight");
  return choice === "alt" || (choice === "auto" && usLayout);
}

/** A key handler for xterm, which calls it before reading `macOptionIsMeta`. */
export function optionKeyHandler(terminal: { options: { macOptionIsMeta?: boolean } }): (event: KeyboardEvent) => boolean {
  // Only the Option key itself says which side it is on.
  const held = new Set<string>();
  return (event) => {
    if (event.code === "AltLeft" || event.code === "AltRight") {
      if (event.type === "keyup") held.delete(event.code);
      else held.add(event.code);
    } else if (!event.altKey) {
      held.clear();
    }
    const { preferences, usLayout } = useAppStore.getState();
    terminal.options.macOptionIsMeta = actsAsAlt(preferences.optionKey, usLayout, held);
    return true;
  };
}

/** Keeps the store up to date with the layout, which can change at any time. */
export function followKeyboardLayout(): () => void {
  const read = (): void => {
    keyboardLayout()
      .then((layout) => useAppStore.getState().setUsLayout(isUsLayout(layout)))
      .catch((error: unknown) => useAppStore.getState().setNotice(`The keyboard layout could not be read. ${String(error)}`));
  };
  read();
  window.addEventListener("focus", read);
  return () => window.removeEventListener("focus", read);
}
