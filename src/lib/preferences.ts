export const OPTION_KEYS = ["auto", "alt", "characters", "left", "right"] as const;

/** What the Option key does in a terminal on a Mac. */
export type OptionKey = (typeof OPTION_KEYS)[number];

/** The parts of the left sidebar that can be folded. */
export const SECTIONS = ["pinned", "workspaces", "machines", "pulls", "agents"] as const;

export type Section = (typeof SECTIONS)[number];

export interface Preferences {
  optionKey: OptionKey;
  playSounds: boolean;
  /** Whether a file opens in a Pulso tab rather than in the editor. */
  filesInPulso: boolean;
  foldedSections: readonly Section[];
}

export const DEFAULT_PREFERENCES: Preferences = { optionKey: "auto", playSounds: true, filesInPulso: true, foldedSections: [] };

/** Reads what was saved, which may be missing or edited by hand. */
export function parsePreferences(saved: unknown): Preferences {
  const fields = (typeof saved === "object" && saved !== null ? saved : {}) as Partial<Record<keyof Preferences, unknown>>;
  return {
    optionKey: OPTION_KEYS.find((choice) => choice === fields.optionKey) ?? DEFAULT_PREFERENCES.optionKey,
    playSounds: typeof fields.playSounds === "boolean" ? fields.playSounds : DEFAULT_PREFERENCES.playSounds,
    filesInPulso: typeof fields.filesInPulso === "boolean" ? fields.filesInPulso : DEFAULT_PREFERENCES.filesInPulso,
    foldedSections: Array.isArray(fields.foldedSections) ? SECTIONS.filter((section) => (fields.foldedSections as unknown[]).includes(section)) : DEFAULT_PREFERENCES.foldedSections,
  };
}
