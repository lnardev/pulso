import { useAppStore } from "../store/useAppStore";
import { useOpenInIde } from "./useOpenInIde";

/** Opens a file where the user chose to: a Pulso tab, or their editor. */
export function useOpenFile(): { error: string | null; open: (path: string) => void } {
  const inPulso = useAppStore((state) => state.preferences.filesInPulso);
  const openTab = useAppStore((state) => state.openFile);
  const editor = useOpenInIde();

  return {
    // Only the editor can fail here; a tab says why inside itself.
    error: inPulso ? null : editor.error,
    open: (path) => (inPulso ? openTab(path) : void editor.open(path)),
  };
}
