import { useRef, useState } from "react";

interface OpenMenu {
  key: string;
  x: number;
  y: number;
}

/** Which entry has its menu open or is being renamed, and where the focus goes back to. */
export function useContextMenu() {
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const before = useRef<Element | null>(null);
  const giveBack = (): void => (before.current as HTMLElement | null)?.focus();

  return {
    menu,
    renaming,
    open(key: string, x: number, y: number): void {
      before.current = document.activeElement;
      setMenu({ key, x, y });
    },
    close(): void {
      setMenu(null);
      giveBack();
    },
    rename(key: string): void {
      setMenu(null);
      setRenaming(key);
    },
    /** `byKey` is false when the field was left for something else, which keeps the focus. */
    endRename(byKey: boolean): void {
      setRenaming(null);
      if (byKey) giveBack();
    },
  };
}
