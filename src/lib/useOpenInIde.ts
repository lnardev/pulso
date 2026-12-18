import { useState } from "react";
import { useAppStore } from "../store/useAppStore";
import { DEFAULT_EDITOR, type Editor, isEditor } from "./editors";
import { openInIde } from "./tauri";

/** Opens folders and files in the preferred editor, keeping why the last attempt failed. */
export function useOpenInIde(): { editor: Editor; error: string | null; open: (path: string) => Promise<void> } {
  const preferred = useAppStore((state) => state.ide);
  const [error, setError] = useState<string | null>(null);
  const editor = isEditor(preferred) ? preferred : DEFAULT_EDITOR;

  const open = async (path: string): Promise<void> => {
    setError(null);
    try {
      await openInIde(path, editor);
    } catch (failure) {
      setError(String(failure));
    }
  };

  return { editor, error, open };
}
