import { acceptCompletion, autocompletion, completeAnyWord, completionKeymap, type CompletionSource, selectedCompletion } from "@codemirror/autocomplete";
import { type Extension, Prec } from "@codemirror/state";
import { type Command, keymap } from "@codemirror/view";

/** The words already in the file, ranked under anything more telling. */
const words: CompletionSource = async (context) => {
  const found = await completeAnyWord(context);
  return found && { ...found, options: found.options.map((option) => ({ ...option, boost: -99 })) };
};

/** Enter takes an abbreviation; next to a plain word it breaks the line, as typed. */
const enter: Command = (view) => selectedCompletion(view.state)?.detail === "Emmet" && acceptCompletion(view);

const listKeys = [...completionKeymap.filter((binding) => binding.key !== "Enter"), { key: "Enter", run: enter }];

/**
 * Suggestions while typing: what `sources` know, then the words of the file.
 * Tab takes the chosen one, else runs `expand`, else is left to indent.
 */
export function completion(sources: CompletionSource[] = [], expand?: Command): Extension {
  return [
    autocompletion({ icons: false, defaultKeymap: false, override: [...sources, words] }),
    Prec.highest(keymap.of(listKeys)),
    Prec.high(keymap.of([{ key: "Tab", run: (view) => acceptCompletion(view) || (expand?.(view) ?? false) }])),
  ];
}
