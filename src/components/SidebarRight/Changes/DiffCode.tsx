import { useEffect, useState } from "react";
import type { DiffLine, DiffLineKind } from "../../../lib/changes";
import type { Coloring, Token } from "../../../lib/highlight";
import { useTheme } from "../../../lib/useAppearance";
import { useAppStore } from "../../../store/useAppStore";

/** Until the colours are ready, the app's own. */
const PLAIN: Record<DiffLineKind, string> = {
  add: "bg-green-950 text-green-300",
  del: "bg-red-950 text-red-300",
  hunk: "text-accent",
  context: "",
  meta: "text-muted",
};

/** Translucent, to sit on any highlight theme's background. */
const TINTED: Record<DiffLineKind, string> = {
  add: "bg-[#2ea0432e]",
  del: "bg-[#f851492e]",
  hunk: "opacity-60",
  context: "",
  meta: "opacity-60",
};

/** `lines` must keep its identity between renders, or it is coloured again each time. */
function useColoring(lines: readonly DiffLine[], path: string): Coloring | null {
  const theme = useAppStore((state) => state.appearance.syntaxTheme);
  const { light } = useTheme();
  const [found, setFound] = useState<{ lines: readonly DiffLine[]; coloring: Coloring } | null>(null);

  useEffect(() => {
    let current = true;
    // Loaded when first needed, so the highlighter does not slow down the start.
    import("../../../lib/highlight")
      .then(({ colorDiff }) => colorDiff(lines, path, theme, light))
      .then((coloring) => {
        if (current) setFound({ lines, coloring });
      })
      .catch((error: unknown) => {
        if (current) useAppStore.getState().setNotice(`Code could not be highlighted. ${String(error)}`);
      });
    return () => {
      current = false;
    };
  }, [lines, path, theme, light]);

  return found?.lines === lines ? found.coloring : null;
}

function Line({ line, tokens, style }: { line: DiffLine; tokens: Token[] | null; style: string }) {
  return (
    <div data-line={line.kind} className={`px-3 ${style}`}>
      {tokens ? (
        <>
          {line.text.charAt(0)}
          {tokens.map((token, index) => (
            <span key={index} style={{ color: token.color }}>
              {token.content}
            </span>
          ))}
        </>
      ) : (
        line.text || " "
      )}
    </div>
  );
}

/** The lines of a diff of `path`, coloured with the highlight theme. */
export function DiffCode({ lines, path }: { lines: readonly DiffLine[]; path: string }) {
  const coloring = useColoring(lines, path);
  const styles = coloring ? TINTED : PLAIN;

  return (
    <pre className="w-max min-w-full select-text font-mono text-xs" style={coloring ? { background: coloring.background, color: coloring.foreground } : undefined}>
      {lines.map((line, index) => (
        <Line key={index} line={line} tokens={coloring?.lines[index] ?? null} style={styles[line.kind]} />
      ))}
    </pre>
  );
}
