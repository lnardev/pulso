import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { EditorState, Prec, type Range, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, drawSelection, EditorView, highlightActiveLine, keymap, lineNumbers } from "@codemirror/view";
import { useEffect, useRef, useState } from "react";
import type { Token } from "../../lib/highlight";
import { useColoring } from "../../lib/useColoring";
import type { Position } from "./CodeView";
import { paintFile } from "./paintFile";

/** How long after the last key the text is coloured again. */
const RECOLOR_AFTER_MS = 150;

const setColors = StateEffect.define<Token[][] | null>();

/** Puts the colour of each token on its stretch of text; the lines must be those of the document. */
function colored(state: EditorState, lines: Token[][] | null): DecorationSet {
  if (!lines || lines.length !== state.doc.lines) return Decoration.none;
  const marks: Range<Decoration>[] = [];
  lines.forEach((tokens, index) => {
    const line = state.doc.line(index + 1);
    let at = 0;
    for (const token of tokens) {
      const end = Math.min(at + token.content.length, line.length);
      if (token.color && end > at) marks.push(Decoration.mark({ attributes: { style: `color: ${token.color}` } }).range(line.from + at, line.from + end));
      at = end;
    }
  });
  return Decoration.set(marks, true);
}

/** The colours of the highlight theme; edits move them along until the text is coloured again. */
const colors = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (marks, transaction) => {
    const effect = transaction.effects.find((entry) => entry.is(setColors));
    return effect ? colored(transaction.state, effect.value) : marks.map(transaction.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

const theme = EditorView.theme({
  "&": { height: "100%", color: "inherit", backgroundColor: "transparent" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "1.6" },
  // The window turns the selection of text off; without this WebKit lets neither a caret nor typing into the editor.
  ".cm-content": { caretColor: "currentColor", paddingBlock: "0.5rem", userSelect: "text", WebkitUserSelect: "text" },
  ".cm-cursor": { borderLeftColor: "currentColor" },
  ".cm-gutters": { color: "var(--color-muted)", backgroundColor: "transparent", border: "none" },
  ".cm-lineNumbers .cm-gutterElement": { paddingInline: "0 1rem", minWidth: "3.5rem", textAlign: "right" },
  ".cm-activeLine": { backgroundColor: "var(--color-hover)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--color-fg)" },
  ".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": {
    backgroundColor: "color-mix(in srgb, var(--color-accent) 35%, transparent)",
  },
});

interface Props {
  /** Decides the colours: the language of the file. */
  path: string;
  /** The text it starts with. Another text means another editor: give it a new `key`. */
  initial: string;
  onChange: (text: string) => void;
  onSave: () => void;
  onPoint: (position: Position) => void;
}

/** The line ending of the text, which saving must not change. */
function lineEnding(text: string): string {
  if (text.includes("\r\n")) return "\r\n";
  return text.includes("\r") && !text.includes("\n") ? "\r" : "\n";
}

/** A plain-text editor with numbered lines and undo, coloured with the colours of the window. */
export function CodeEditor({ initial, path, onChange, onSave, onPoint }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  // The text the colours are made for: it follows the typing a moment late.
  const [snapshot, setSnapshot] = useState(initial);
  const [look, setLook] = useState<{ background: string; foreground: string } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const coloring = useColoring(paintFile, snapshot, path);
  const recolor = (text: string): void => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSnapshot(text), RECOLOR_AFTER_MS);
  };
  // The editor is built once; these always call the latest handlers.
  const handlers = useRef({ onChange, onSave, onPoint, recolor });
  handlers.current = { onChange, onSave, onPoint, recolor };

  useEffect(() => {
    const editor = view.current;
    if (!editor || !coloring) return;
    setLook({ background: coloring.background, foreground: coloring.foreground });
    // Text typed since then is coloured by the next round.
    if (editor.state.sliceDoc() === snapshot) editor.dispatch({ effects: setColors.of(coloring.lines) });
  }, [coloring, snapshot]);

  useEffect(() => {
    if (!host.current) return;
    // The browser may leave the whole text selected when the editor takes the focus; only the user's own selection counts.
    let touched = false;
    const touch = (): boolean => {
      touched = true;
      return false;
    };
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: initial,
        extensions: [
          Prec.highest(EditorView.domEventHandlers({ mousedown: touch, touchstart: touch, keydown: touch })),
          EditorState.transactionFilter.of((transaction) => {
            const all = transaction.selection?.ranges.some((range) => range.from === 0 && range.to === transaction.newDoc.length && range.to > 0);
            return !touched && all && !transaction.docChanged ? [] : transaction;
          }),
          lineNumbers(),
          colors,
          history(),
          drawSelection(),
          highlightActiveLine(),
          EditorState.lineSeparator.of(lineEnding(initial)),
          EditorState.tabSize.of(4),
          theme,
          keymap.of([
            {
              key: "Mod-s",
              preventDefault: true,
              run: () => {
                handlers.current.onSave();
                return true;
              },
            },
            indentWithTab,
            ...historyKeymap,
            ...defaultKeymap,
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const text = update.state.sliceDoc();
              handlers.current.onChange(text);
              handlers.current.recolor(text);
            }
            if (update.docChanged || update.selectionSet) {
              const head = update.state.selection.main.head;
              const line = update.state.doc.lineAt(head);
              handlers.current.onPoint({ line: line.number, column: head - line.from + 1 });
            }
          }),
        ],
      }),
    });
    view.current = editor;
    editor.focus();
    return () => {
      window.clearTimeout(timer.current);
      view.current = null;
      editor.destroy();
    };
    // `initial` is only the starting text.
  }, []);

  return <div ref={host} className="min-h-0 flex-1 overflow-hidden font-mono code-text" style={look ? { background: look.background, color: look.foreground } : undefined} />;
}
