import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { search, searchKeymap } from "@codemirror/search";
import { ChangeSet, Compartment, EditorState, Prec, type Range, StateEffect, StateField, Text } from "@codemirror/state";
import { Decoration, type DecorationSet, drawSelection, EditorView, keymap, lineNumbers } from "@codemirror/view";
import { useEffect, useRef, useState } from "react";
import type { Token } from "../../lib/highlight";
import { useColorWait } from "../../lib/useColorWait";
import { useColoring } from "../../lib/useColoring";
import type { Position } from "./CodeView";
import { conflictMarks } from "./conflictMarks";
import type { EmmetSyntax } from "./emmet";
import { paintFile } from "./paintFile";

/** While typing, the least time between two rounds of colouring. */
const RECOLOR_AFTER_MS = 100;

/** The files where Emmet suggestions are of use. */
function emmetSyntax(path: string): EmmetSyntax | null {
  if (/\.html?$/i.test(path)) return "html";
  if (/\.(css|scss|less)$/i.test(path)) return "css";
  return /\.[jt]sx$/i.test(path) ? "jsx" : null;
}

const setColors = StateEffect.define<DecorationSet>();

/** Puts the colour of each token on its stretch of text; the lines must be those of the document. */
function colored(doc: Text, lines: Token[][] | null): DecorationSet {
  if (!lines || lines.length !== doc.lines) return Decoration.none;
  const marks: Range<Decoration>[] = [];
  lines.forEach((tokens, index) => {
    const line = doc.line(index + 1);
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
    return effect ? effect.value : marks.map(transaction.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

const theme = EditorView.theme({
  "&": { height: "100%", color: "inherit", backgroundColor: "transparent" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "var(--code-line-height)" },
  // The window turns the selection of text off; without this WebKit lets neither a caret nor typing into the editor.
  ".cm-content": { caretColor: "currentColor", paddingBlock: "0.5rem", userSelect: "text", WebkitUserSelect: "text" },
  ".cm-cursor": { borderLeftColor: "currentColor" },
  ".cm-gutters": { color: "var(--color-muted)", backgroundColor: "transparent", border: "none" },
  ".cm-lineNumbers .cm-gutterElement": { paddingInline: "0 1rem", minWidth: "3.5rem", textAlign: "right" },
  ".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": {
    backgroundColor: "color-mix(in srgb, var(--color-accent) 35%, transparent)",
  },
  // The search bar, in the colours of the window rather than CodeMirror's light ones.
  ".cm-panels": { color: "inherit", backgroundColor: "var(--color-bg)" },
  ".cm-panels-top": { borderBottom: "1px solid var(--color-border)" },
  ".cm-textfield": { border: "1px solid var(--color-border)", borderRadius: "4px", backgroundColor: "transparent", userSelect: "text", WebkitUserSelect: "text" },
  ".cm-button": { border: "1px solid var(--color-border)", borderRadius: "4px", background: "transparent" },
  // A pressed button too: CodeMirror's own rule for it weighs more than the one above.
  ".cm-button:active": { background: "var(--color-hover)" },
  // The list of suggestions and the gaps of a snippet, likewise.
  ".cm-tooltip": { color: "inherit", backgroundColor: "var(--color-bg)", border: "1px solid var(--color-border)", borderRadius: "6px" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": { padding: "0.125rem 0.5rem" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": { color: "inherit", backgroundColor: "var(--color-hover)" },
  ".cm-completionDetail": { float: "right", marginLeft: "2rem", color: "var(--color-muted)" },
  ".cm-snippetField": { backgroundColor: "color-mix(in srgb, var(--color-accent) 20%, transparent)" },
  ".cm-searchMatch": { backgroundColor: "color-mix(in srgb, var(--color-accent) 25%, transparent)" },
  ".cm-searchMatch-selected": { backgroundColor: "color-mix(in srgb, var(--color-accent) 55%, transparent)" },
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

/** A plain-text editor with numbered lines and undo, on the colours of the window, its words coloured by the highlight theme. */
export function CodeEditor({ initial, path, onChange, onSave, onPoint }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const suggestions = useRef(new Compartment());
  // The text the colours are made for: it follows the typing a moment late.
  const [snapshot, setSnapshot] = useState(initial);
  const timer = useRef<number | undefined>(undefined);
  // Set once the colours are on the editor, a moment after they arrive.
  const [painted, setPainted] = useState(false);
  const held = useColorWait(painted);
  // What was typed since `snapshot` was taken: its colours are moved along by it.
  const since = useRef<ChangeSet | null>(null);
  // True while colours are on their way; asking again would throw them away.
  const painting = useRef(true);
  // Kept for the life of the editor, as `useColoring` asks; a round that fails must not stop the ones after it.
  const [paint] = useState(
    (): typeof paintFile =>
      (...args) =>
        paintFile(...args).catch((error: unknown) => {
          painting.current = false;
          throw error;
        }),
  );
  const coloring = useColoring(paint, snapshot, path);
  const asked = useRef({ text: initial, at: 0 });
  const recolor = (): void => {
    if (timer.current !== undefined || painting.current) return;
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      const editor = view.current;
      if (!editor) return;
      const text = editor.state.sliceDoc();
      if (text === asked.current.text) return;
      asked.current = { text, at: performance.now() };
      since.current = ChangeSet.empty(editor.state.doc.length);
      painting.current = true;
      setSnapshot(text);
    }, Math.max(0, asked.current.at + RECOLOR_AFTER_MS - performance.now()));
  };
  // The editor is built once; these always call the latest handlers.
  const handlers = useRef({ onChange, onSave, onPoint, recolor });
  handlers.current = { onChange, onSave, onPoint, recolor };

  useEffect(() => {
    const editor = view.current;
    if (!editor || !coloring) return;
    const marks = colored(Text.of(snapshot.split(editor.state.lineBreak)), coloring.lines);
    editor.dispatch({ effects: setColors.of(since.current ? marks.map(since.current) : marks) });
    setPainted(true);
    painting.current = false;
    // Text typed since then is coloured by the next round.
    if (editor.state.sliceDoc() !== snapshot) handlers.current.recolor();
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
          EditorView.lineWrapping,
          colors,
          conflictMarks,
          history(),
          search({ top: true }),
          drawSelection(),
          EditorState.lineSeparator.of(lineEnding(initial)),
          EditorState.tabSize.of(4),
          theme,
          suggestions.current.of([]),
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
            ...searchKeymap,
            ...historyKeymap,
            ...defaultKeymap,
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const text = update.state.sliceDoc();
              handlers.current.onChange(text);
              since.current = since.current?.compose(update.changes) ?? update.changes;
              handlers.current.recolor();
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
      timer.current = undefined;
      view.current = null;
      editor.destroy();
    };
    // `initial` is only the starting text.
  }, []);

  // Suggestions load after the editor, and Emmet, the heavier part, only for the languages that use it.
  const syntax = emmetSyntax(path);
  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    let current = true;
    const loaded = syntax ? import("./emmet").then(({ emmet }) => emmet(syntax)) : import("./words").then(({ completion }) => completion());
    void loaded.then((extension) => {
      if (current && view.current === editor) editor.dispatch({ effects: suggestions.current.reconfigure(extension) });
    });
    return () => {
      current = false;
    };
  }, [syntax]);

  return <div ref={host} className={`min-h-0 flex-1 overflow-hidden bg-bg font-mono code-text text-fg ${held ? "opacity-0" : ""}`} />;
}
