import { useEffect, useSyncExternalStore } from "react";
import { useAppStore } from "../store/useAppStore";
import { setZoom } from "./tauri";
import { applyTheme, applyType, type Theme, themeFor } from "./themes";

// Absent where there is no system preference to read.
const systemQuery = (): MediaQueryList | undefined => window.matchMedia?.("(prefers-color-scheme: dark)");

const systemIsDark = (): boolean => systemQuery()?.matches ?? true;

function onSystemChange(notify: () => void): () => void {
  const query = systemQuery();
  query?.addEventListener("change", notify);
  return () => query?.removeEventListener("change", notify);
}

/** The theme to show now, following the system when asked to. */
export function useTheme(): Theme {
  const appearance = useAppStore((state) => state.appearance);
  const systemDark = useSyncExternalStore(onSystemChange, systemIsDark);
  return themeFor(appearance, systemDark);
}

/** Applies the theme, the fonts and the zoom to the whole window. */
export function useAppearance(): void {
  const theme = useTheme();
  const appearance = useAppStore((state) => state.appearance);
  const { zoom } = appearance;

  useEffect(() => applyTheme(theme), [theme]);
  useEffect(() => applyType(appearance), [appearance]);
  useEffect(() => {
    setZoom(zoom / 100).catch((error: unknown) => useAppStore.getState().setNotice(`Zoom could not be applied. ${String(error)}`));
  }, [zoom]);
}
