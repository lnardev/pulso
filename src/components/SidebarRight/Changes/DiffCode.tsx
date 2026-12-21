import { useMemo } from "react";
import { type DiffLine, type DiffLineKind, inlineChanges, splitAt } from "../../../lib/changes";
import type { Coloring, Token } from "../../../lib/highlight";
import { type Paint, useColoring } from "../../../lib/useColoring";

/** Until the colours are ready, the app's own. */
const PLAIN: Record<DiffLineKind, string> = {
  add: "bg-green-950 text-green-300",
  del: "bg-red-950 text-red-300",
  hunk: "bg-[#388bfd1a] text-muted",
  context: "",
  meta: "text-muted",
};

/** Translucent, to sit on any highlight theme's background. */
const TINTED: Record<DiffLineKind, string> = {
  add: "bg-[#2ea0432e]",
  del: "bg-[#f851492e]",
  hunk: "bg-[#388bfd1a] opacity-80",
  context: "",
  meta: "opacity-60",
};

/** The columns of line numbers, a shade deeper than the line they belong to. */
const GUTTER: Record<DiffLineKind, string> = {
  add: "bg-[#2ea04340]",
  del: "bg-[#f8514940]",
  hunk: "",
  context: "bg-[#8b949e1a]",
  meta: "",
};

/** What changed inside a line, deeper still. */
const CHANGED: Record<"add" | "del", string> = { add: "bg-[#2ea04366]", del: "bg-[#f8514966]" };

// Loaded when first needed, so the highlighter does not slow down the start.
const paintDiff: Paint<readonly DiffLine[], Coloring> = async (lines, path, theme, light) =>
  (await import("../../../lib/highlight")).colorDiff(lines, path, theme, light);

const CODE_KINDS: ReadonlySet<DiffLineKind> = new Set(["add", "del", "context"]);

const LineNumber = ({ no, tint }: { no: number | null; tint: string }) => (
  <span aria-hidden className={`w-12 shrink-0 select-none pr-2 text-right text-muted ${tint}`}>
    {no}
  </span>
);

interface LineProps {
  line: DiffLine;
  tokens: Token[] | null;
  style: string;
  /** The characters of the line that differ from the one it replaces. */
  range: [number, number] | null;
}

function Line({ line, tokens, style, range }: LineProps) {
  const code = CODE_KINDS.has(line.kind);
  const body = code ? line.text.slice(1) : line.text;
  const tint = GUTTER[line.kind];
  const deeper = line.kind === "add" || line.kind === "del" ? CHANGED[line.kind] : "";

  return (
    <div data-line={line.kind} className={`flex ${style}`}>
      {/* Numbers and marker are columns of their own, left out of a copy. */}
      <LineNumber no={line.oldNo} tint={tint} />
      <LineNumber no={line.newNo} tint={tint} />
      <span aria-hidden className="w-6 shrink-0 select-none text-center opacity-70">
        {code ? line.text.charAt(0) : ""}
      </span>
      <span className="pr-3">
        {splitAt(tokens && code ? tokens : [{ content: body || " " }], code ? range : null).map((piece, index) => (
          <span key={index} className={piece.changed ? deeper : undefined} style={piece.color ? { color: piece.color } : undefined}>
            {piece.content}
          </span>
        ))}
      </span>
    </div>
  );
}

/** The lines of a diff of `path`, coloured with the highlight theme. */
export function DiffCode({ lines, path }: { lines: readonly DiffLine[]; path: string }) {
  // `lines` must keep its identity between renders, or it is coloured again each time.
  const coloring = useColoring(paintDiff, lines, path);
  const styles = coloring ? TINTED : PLAIN;
  const ranges = useMemo(() => inlineChanges(lines), [lines]);

  return (
    <pre className="w-max min-w-full select-text font-mono code-text" style={coloring ? { background: coloring.background, color: coloring.foreground } : undefined}>
      {lines.map((line, index) => (
        <Line key={index} line={line} tokens={coloring?.lines[index] ?? null} style={styles[line.kind]} range={ranges.get(index) ?? null} />
      ))}
    </pre>
  );
}
