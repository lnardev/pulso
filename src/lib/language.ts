export interface Language {
  name: string;
  /** The extensions that mean it; the first stands for it when it is chosen. */
  extensions: readonly string[];
}

const PLAIN: Language = { name: "Plain Text", extensions: ["txt"] };

/** The languages the editor can colour, by name. */
export const LANGUAGE_LIST: readonly Language[] = [
  PLAIN,
  ...(
    [
      ["C", "c h"], ["C++", "cpp cc hpp"], ["CSS", "css"], ["Go", "go"], ["HTML", "html htm"], ["Java", "java"],
      ["JavaScript", "js cjs mjs"], ["JavaScript JSX", "jsx"], ["JSON", "json"], ["Kotlin", "kt"], ["Markdown", "md"],
      ["PHP", "php"], ["Python", "py"], ["Ruby", "rb"], ["Rust", "rs"], ["Shell Script", "sh bash zsh"], ["SQL", "sql"],
      ["Swift", "swift"], ["TOML", "toml"], ["TypeScript", "ts cts mts"], ["TypeScript JSX", "tsx"], ["YAML", "yaml yml"],
    ] as const
  ).map(([name, extensions]) => ({ name, extensions: extensions.split(" ") })),
];

const FIRST_LINES: readonly [RegExp, string][] = [
  [/^#!.*\b(ba|z|da)?sh\b/, "Shell Script"],
  [/^#!.*\bpython/, "Python"],
  [/^#!.*\bnode\b/, "JavaScript"],
  [/^#!.*\bruby\b/, "Ruby"],
  [/^\s*<\?php\b/, "PHP"],
  [/^\s*<(!doctype html|html)\b/i, "HTML"],
];

const named = (name: string): Language => LANGUAGE_LIST.find((language) => language.name === name) ?? PLAIN;

const byExtension = (path: string): Language | undefined => {
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return LANGUAGE_LIST.find((language) => language.extensions.includes(extension));
};

/** What a file is, by its extension or, without a known one, by its first line. */
export function detectLanguage(path: string, text: string): Language {
  const first = text.slice(0, 200).split("\n", 1)[0];
  return byExtension(path) ?? named(FIRST_LINES.find(([pattern]) => pattern.test(first))?.[1] ?? PLAIN.name);
}

/**
 * The path the editor goes by for colours and abbreviations: a stand-in of the
 * language when it was chosen or read from the first line, else the file's own.
 */
export function colorPath(chosen: string | undefined, path: string, text: string): string {
  if (chosen) return `file.${named(chosen).extensions[0]}`;
  const detected = detectLanguage(path, text);
  return byExtension(path) || detected === PLAIN ? path : `file.${detected.extensions[0]}`;
}
