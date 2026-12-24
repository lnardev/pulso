import { type EditorState, type Range, StateField, Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { type Conflict, findConflicts } from "../../lib/conflicts";

type Choice = "current" | "incoming" | "both";

const CHOICES: ReadonlyArray<[Choice, string]> = [
  ["current", "Accept current"],
  ["incoming", "Accept incoming"],
  ["both", "Accept both"],
];

/** Puts the chosen lines where the whole conflict was. */
function solve(view: EditorView, conflict: Conflict, choice: Choice): void {
  const { doc } = view.state;
  const between = (after: number, before: number): string[] => Array.from({ length: before - after - 1 }, (_, index) => doc.line(after + 1 + index).text);
  const current = between(conflict.start, conflict.base ?? conflict.middle);
  const incoming = between(conflict.middle, conflict.end);
  const kept = { current, incoming, both: [...current, ...incoming] }[choice];
  const followed = conflict.end < doc.lines;
  // Lines rather than one string, so that they take the line ending of the file.
  const insert = Text.of(followed ? [...kept, ""] : kept.length > 0 ? kept : [""]);
  view.dispatch({ changes: { from: doc.line(conflict.start).from, to: followed ? doc.line(conflict.end + 1).from : doc.length, insert }, userEvent: "input" });
}

/** The buttons over a conflict. */
class Choices extends WidgetType {
  constructor(private readonly conflict: Conflict) {
    super();
  }

  eq(other: Choices): boolean {
    const { start, base, middle, end } = this.conflict;
    return other.conflict.start === start && other.conflict.base === base && other.conflict.middle === middle && other.conflict.end === end;
  }

  toDOM(view: EditorView): HTMLElement {
    const bar = document.createElement("div");
    bar.className = "cm-conflict-choices";
    for (const [choice, label] of CHOICES) {
      const button = bar.appendChild(document.createElement("button"));
      button.type = "button";
      button.textContent = label;
      button.addEventListener("click", () => solve(view, this.conflict, choice));
    }
    return bar;
  }
}

const current = Decoration.line({ class: "cm-conflict-current" });
const incoming = Decoration.line({ class: "cm-conflict-incoming" });

function decorate(state: EditorState): DecorationSet {
  const marks: Range<Decoration>[] = [];
  for (const conflict of findConflicts(state.doc.iterLines())) {
    marks.push(Decoration.widget({ widget: new Choices(conflict), block: true, side: -1 }).range(state.doc.line(conflict.start).from));
    const paint = (from: number, to: number, mark: Decoration): void => {
      for (let number = from; number <= to; number += 1) marks.push(mark.range(state.doc.line(number).from));
    };
    paint(conflict.start, (conflict.base ?? conflict.middle) - 1, current);
    paint(conflict.middle + 1, conflict.end, incoming);
  }
  return Decoration.set(marks, true);
}

const field = StateField.define<DecorationSet>({
  create: decorate,
  update: (marks, transaction) => (transaction.docChanged ? decorate(transaction.state) : marks),
  provide: (from) => EditorView.decorations.from(from),
});

const theme = EditorView.theme({
  ".cm-conflict-current": { backgroundColor: "color-mix(in srgb, #22c55e 18%, transparent)" },
  ".cm-conflict-incoming": { backgroundColor: "color-mix(in srgb, #3b82f6 18%, transparent)" },
  ".cm-conflict-choices": { display: "flex", gap: "0.5rem", paddingBlock: "0.125rem", paddingInline: "0.25rem" },
  ".cm-conflict-choices button": { border: "1px solid var(--color-border)", borderRadius: "4px", paddingInline: "0.5rem", fontSize: "0.75rem", color: "var(--color-muted)" },
  ".cm-conflict-choices button:hover": { backgroundColor: "var(--color-hover)", color: "inherit" },
});

/** Colours the two sides of each merge conflict and offers to keep either or both. */
export const conflictMarks = [field, theme];
