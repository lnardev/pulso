import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, keymap, lineNumbers } from "@codemirror/view";
import { useEffect, useRef } from "react";
import type { Position } from "./CodeView";

const theme = EditorView.theme({
  "&": { height: "100%", color: "var(--color-fg)", backgroundColor: "var(--color-bg)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "1.6" },
  ".cm-content": { caretColor: "var(--color-fg)", paddingBlock: "0.5rem" },
  ".cm-cursor": { borderLeftColor: "var(--color-fg)" },
  ".cm-gutters": { color: "var(--color-muted)", backgroundColor: "var(--color-bg)", border: "none" },
  ".cm-lineNumbers .cm-gutterElement": { paddingInline: "0 1rem", minWidth: "3.5rem", textAlign: "right" },
  ".cm-activeLine": { backgroundColor: "var(--color-hover)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--color-fg)" },
  ".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": {
    backgroundColor: "color-mix(in srgb, var(--color-accent) 35%, transparent)",
  },
});

interface Props {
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
export function CodeEditor({ initial, onChange, onSave, onPoint }: Props) {
  const host = useRef<HTMLDivElement>(null);
  // The editor is built once; these always call the latest handlers.
  const handlers = useRef({ onChange, onSave, onPoint });
  handlers.current = { onChange, onSave, onPoint };

  useEffect(() => {
    if (!host.current) return;
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: initial,
        extensions: [
          lineNumbers(),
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
            if (update.docChanged) handlers.current.onChange(update.state.sliceDoc());
            if (update.docChanged || update.selectionSet) {
              const head = update.state.selection.main.head;
              const line = update.state.doc.lineAt(head);
              handlers.current.onPoint({ line: line.number, column: head - line.from + 1 });
            }
          }),
        ],
      }),
    });
    view.focus();
    return () => view.destroy();
    // `initial` is only the starting text.
  }, []);

  return <div ref={host} className="min-h-0 flex-1 overflow-hidden font-mono code-text" />;
}
