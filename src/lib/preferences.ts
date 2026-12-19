export const OPTION_KEYS = ["auto", "alt", "characters", "left", "right"] as const;

/** What the Option key does in a terminal on a Mac. */
export type OptionKey = (typeof OPTION_KEYS)[number];

export interface Preferences {
  optionKey: OptionKey;
  playSounds: boolean;
  /** Whether a file opens in a Pulso tab rather than in the editor. */
  filesInPulso: boolean;
}

export const DEFAULT_PREFERENCES: Preferences = { optionKey: "auto", playSounds: true, filesInPulso: true };

/** Reads what was saved, which may be missing or edited by hand. */
export function parsePreferences(saved: unknown): Preferences {
  const fields = (typeof saved === "object" && saved !== null ? saved : {}) as Partial<Record<keyof Preferences, unknown>>;
  return {
    optionKey: OPTION_KEYS.find((choice) => choice === fields.optionKey) ?? DEFAULT_PREFERENCES.optionKey,
    playSounds: typeof fields.playSounds === "boolean" ? fields.playSounds : DEFAULT_PREFERENCES.playSounds,
    filesInPulso: typeof fields.filesInPulso === "boolean" ? fields.filesInPulso : DEFAULT_PREFERENCES.filesInPulso,
  };
}
