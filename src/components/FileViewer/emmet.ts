import { acceptCompletion, autocompletion, type Completion, type CompletionContext, type CompletionResult, snippet } from "@codemirror/autocomplete";
import { type EditorState, type Extension, Prec } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";
import expand, { extract, resolveConfig } from "emmet";

export type EmmetSyntax = "html" | "css" | "jsx";

const TAGS = (
  "a abbr address area article aside audio b base bdi bdo blockquote body br button canvas caption cite code col colgroup data datalist dd del " +
  "details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input " +
  "ins kbd label legend li link main map mark menu meta meter nav noscript object ol optgroup option output p param picture plaintext portal pre " +
  "progress q rp rt ruby s samp script search section select slot small source span strong style sub summary sup svg table tbody td template " +
  "textarea tfoot th thead time title tr track u ul var video wbr"
).split(" ");

const NAMES = [...new Set([...TAGS, "!", ...Object.keys(resolveConfig({ syntax: "html" }).snippets)])].sort();

/** An abbreviation before the caret and the snippet it stands for. */
interface Found {
  from: number;
  abbreviation: string;
  template: string;
}

/** The snippet of an abbreviation, in CodeMirror's template syntax. */
function template(abbreviation: string, syntax: EmmetSyntax): string {
  return expand(abbreviation, {
    type: syntax === "css" ? "stylesheet" : "markup",
    syntax,
    options: {
      "jsx.enabled": syntax === "jsx",
      "output.field": (index: number, placeholder: string) => (placeholder ? `\${${index}:${placeholder}}` : `\${${index}}`),
      "output.text": (text: string) => text.replace(/[{}]/g, "\\$&"),
    },
  });
}

/** True where a tag may start: at the head of a line or after another tag, outside scripts and styles. */
function takesMarkup(state: EditorState, from: number): boolean {
  const before = state.sliceDoc(state.doc.lineAt(from).from, from).trimEnd();
  if (before !== "" && !before.endsWith(">")) return false;
  const above = state.sliceDoc(0, from).toLowerCase();
  return ["script", "style"].every((name) => above.lastIndexOf(`<${name}`) <= above.lastIndexOf(`</${name}`));
}

/** True where a declaration may start: inside a rule, at the head of a line or after another declaration. */
function takesDeclaration(state: EditorState, from: number): boolean {
  const above = state.sliceDoc(0, from);
  if (above.split("{").length <= above.split("}").length) return false;
  const before = state.sliceDoc(state.doc.lineAt(from).from, from).trimEnd();
  return before === "" || before.endsWith("{") || before.endsWith(";");
}

/** The abbreviation that ends at `position`, if it is one that belongs there. */
function abbreviationAt(state: EditorState, position: number, syntax: EmmetSyntax, typing = false): Found | null {
  const line = state.doc.lineAt(position);
  const found = extract(line.text, position - line.from, { type: syntax === "css" ? "stylesheet" : "markup", lookAhead: false });
  if (!found) return null;
  const from = line.from + found.start;
  const { abbreviation } = found;
  if (syntax === "css" ? !takesDeclaration(state, from) : !takesMarkup(state, from)) return null;
  const head = /^[A-Za-z!][\w:!-]*/.exec(abbreviation)?.[0];
  // While typing, the start of a name is enough; to expand, the name has to be whole.
  const named = (name: string): boolean => NAMES.includes(name) || (typing && name === abbreviation && NAMES.some((entry) => entry.startsWith(name)));
  if (syntax !== "css" && !(head ? named(head) : /^[.#][A-Za-z]/.test(abbreviation))) return null;
  try {
    const expanded = template(abbreviation, syntax);
    // A property Emmet does not know comes back under its own name.
    if (syntax === "css" && expanded.startsWith(`${abbreviation}: `)) return null;
    return { from, abbreviation, template: expanded };
  } catch {
    // Half-typed abbreviations, such as an open bracket, do not parse yet.
    return null;
  }
}

function option(label: string, expanded: string): Completion {
  return { label, detail: "Emmet", apply: (view: EditorView, completion: Completion, from: number, to: number) => snippet(expanded)(view, completion, from, to) };
}

/** While typing: the names that begin with a bare word, or the one expansion of a longer abbreviation. */
function complete(context: CompletionContext, syntax: EmmetSyntax): CompletionResult | null {
  const found = abbreviationAt(context.state, context.pos, syntax, true);
  if (!found) return null;
  const { from, abbreviation } = found;
  const bare = syntax === "html" && /^[A-Za-z!][A-Za-z0-9:]*$/.test(abbreviation);
  // The start of a name, such as "ht", is not offered as a tag of its own.
  const options = bare && !NAMES.includes(abbreviation) ? [] : [option(abbreviation, found.template)];
  if (bare) {
    for (const name of NAMES) {
      if (name !== abbreviation && name.startsWith(abbreviation)) options.push({ ...option(name, template(name, syntax)), boost: -1 });
    }
  }
  return options.length > 0 ? { from, options, filter: false } : null;
}

function expandAtCaret(view: EditorView, syntax: EmmetSyntax): boolean {
  const { main, ranges } = view.state.selection;
  if (!main.empty || ranges.length > 1) return false;
  const found = abbreviationAt(view.state, main.head, syntax);
  if (!found) return false;
  snippet(found.template)(view, null, found.from, main.head);
  return true;
}

/** Emmet abbreviations: a list while typing HTML and CSS, and Tab to expand. JSX only answers to Tab, so code is not interrupted. */
export function emmet(syntax: EmmetSyntax): Extension {
  return [
    autocompletion({
      activateOnTyping: syntax !== "jsx",
      icons: false,
      override: syntax === "jsx" ? [] : [(context) => complete(context, syntax)],
    }),
    Prec.high(keymap.of([{ key: "Tab", run: (view) => acceptCompletion(view) || expandAtCaret(view, syntax) }])),
  ];
}
