import { memo, useMemo } from "react";
import type { Token } from "../../lib/highlight";
import { linesOf } from "../../lib/text";
import { useColoring } from "../../lib/useColoring";
import { useColorWait } from "../../lib/useColorWait";
import { paintFile } from "./paintFile";

export interface Position {
  line: number;
  column: number;
}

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
    <div data-line={number} className="flex min-h-[calc(var(--code-line-height)*1em)] leading-[var(--code-line-height)]">
      <span aria-hidden className="sticky left-0 w-14 shrink-0 select-none pr-4 text-right text-muted" style={{ background }}>
        {number}
      </span>
      <code className="min-w-0 flex-1 whitespace-pre-wrap pr-4 [overflow-wrap:anywhere]">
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
  const held = useColorWait(coloring !== null);
  const lines = useMemo(() => linesOf(text), [text]);
  const background = coloring?.background ?? "var(--color-bg)";
  const point = (): void => {
    const position = caret();
    if (position) onPoint(position);
  };

  return (
    <pre className={`min-h-0 flex-1 select-text overflow-auto py-2 font-mono code-text [tab-size:4] ${held ? "opacity-0" : ""}`} style={{ background, color: coloring?.foreground }} onMouseUp={point}>
      {lines.map((line, index) => (
        <Line key={index} number={index + 1} text={line} tokens={coloring?.lines?.[index]} background={background} />
      ))}
    </pre>
  );
});
