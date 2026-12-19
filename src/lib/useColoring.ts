import { useEffect, useState } from "react";
import { useAppStore } from "../store/useAppStore";
import type { SyntaxTheme } from "./appearance";
import { useTheme } from "./useAppearance";

export type Paint<S, T> = (source: S, path: string, theme: SyntaxTheme, light: boolean) => Promise<T>;

/**
 * What `paint` makes of `source` in the highlight theme; `null` until ready.
 * `paint` and `source` must keep their identity, or it is coloured on each render.
 */
export function useColoring<S, T>(paint: Paint<S, T>, source: S, path: string): T | null {
  const theme = useAppStore((state) => state.appearance.syntaxTheme);
  const { light } = useTheme();
  const [found, setFound] = useState<{ source: S; coloring: T } | null>(null);

  useEffect(() => {
    let current = true;
    paint(source, path, theme, light)
      .then((coloring) => {
        if (current) setFound({ source, coloring });
      })
      .catch((error: unknown) => {
        if (current) useAppStore.getState().setNotice(`Code could not be highlighted. ${String(error)}`);
      });
    return () => {
      current = false;
    };
  }, [paint, source, path, theme, light]);

  return found?.source === source ? found.coloring : null;
}
