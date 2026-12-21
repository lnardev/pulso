import type { DiffLine, DiffLineKind } from "../../../lib/changes";
import type { Coloring, Token } from "../../../lib/highlight";
import { type Paint, useColoring } from "../../../lib/useColoring";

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

// Loaded when first needed, so the highlighter does not slow down the start.
const paintDiff: Paint<readonly DiffLine[], Coloring> = async (lines, path, theme, light) =>
  (await import("../../../lib/highlight")).colorDiff(lines, path, theme, light);

const CODE_KINDS: ReadonlySet<DiffLineKind> = new Set(["add", "del", "context"]);

function Line({ line, tokens, style }: { line: DiffLine; tokens: Token[] | null; style: string }) {
  const code = CODE_KINDS.has(line.kind);
  const body = code ? line.text.slice(1) : line.text;

  return (
    <div data-line={line.kind} className={`px-3 ${style}`}>
      {/* The marker has a column of its own, apart from the code, and is left out of a copy. */}
      {code && (
        <span aria-hidden className="mr-3 inline-block w-3 select-none text-center opacity-70">
          {line.text.charAt(0)}
        </span>
      )}
      {tokens && code ? (
        tokens.map((token, index) => (
          <span key={index} style={{ color: token.color }}>
            {token.content}
          </span>
        ))
      ) : (
        body || " "
      )}
    </div>
  );
}

/** The lines of a diff of `path`, coloured with the highlight theme. */
export function DiffCode({ lines, path }: { lines: readonly DiffLine[]; path: string }) {
  // `lines` must keep its identity between renders, or it is coloured again each time.
  const coloring = useColoring(paintDiff, lines, path);
  const styles = coloring ? TINTED : PLAIN;

  return (
    <pre className="w-max min-w-full select-text font-mono code-text" style={coloring ? { background: coloring.background, color: coloring.foreground } : undefined}>
      {lines.map((line, index) => (
        <Line key={index} line={line} tokens={coloring?.lines[index] ?? null} style={styles[line.kind]} />
      ))}
    </pre>
  );
}
