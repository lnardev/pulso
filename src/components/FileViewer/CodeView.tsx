import { memo, useMemo } from "react";
import type { FileColoring, Token } from "../../lib/highlight";
import { linesOf } from "../../lib/text";
import { type Paint, useColoring } from "../../lib/useColoring";

export interface Position {
  line: number;
  column: number;
}

// Loaded when first needed, so the highlighter does not slow down the start.
const paintFile: Paint<string, FileColoring> = async (text, path, theme, light) =>
  (await import("../../lib/highlight")).colorFile(text, path, theme, light);

/** Where the caret was left, counted in the text of its line. */
function caret(): Position | null {
  const selection = window.getSelection();
  const node = selection?.focusNode;
  const code = (node instanceof Element ? node : node?.parentElement)?.closest("code");
  const row = code?.closest<HTMLElement>("[data-line]");
  if (!selection || !node || !code || !row) return null;
  const before = document.createRange();
  before.setStart(code, 0);
  before.setEnd(node, selection.focusOffset);
  return { line: Number(row.dataset.line), column: before.toString().length + 1 };
}

function Line({ number, text, tokens, background }: { number: number; text: string; tokens?: Token[]; background: string }) {
  return (
    <div data-line={number} className="flex min-h-[1.6em] leading-[1.6]">
      <span aria-hidden className="sticky left-0 w-14 shrink-0 select-none pr-4 text-right text-muted" style={{ background }}>
        {number}
      </span>
      <code className="whitespace-pre pr-4">
        {tokens
          ? tokens.map((token, index) => (
              <span key={index} style={{ color: token.color }}>
                {token.content}
              </span>
            ))
          : text}
      </code>
    </div>
  );
}

interface CodeViewProps {
  text: string;
  path: string;
  onPoint: (position: Position) => void;
}

/** A file with numbered lines, coloured with the highlight theme. Memoised: a long file is slow to draw. */
export const CodeView = memo(function CodeView({ text, path, onPoint }: CodeViewProps) {
  const coloring = useColoring(paintFile, text, path);
  const lines = useMemo(() => linesOf(text), [text]);
  const background = coloring?.background ?? "var(--color-bg)";
  const point = (): void => {
    const position = caret();
    if (position) onPoint(position);
  };

  return (
    <pre className="min-h-0 flex-1 select-text overflow-auto py-2 font-mono code-text [tab-size:4]" style={{ background, color: coloring?.foreground }} onMouseUp={point}>
      <div className="w-max min-w-full">
        {lines.map((line, index) => (
          <Line key={index} number={index + 1} text={line} tokens={coloring?.lines?.[index]} background={background} />
        ))}
      </div>
    </pre>
  );
});
