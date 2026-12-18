/** Editors the backend accepts, by command name. */
export const EDITORS = { code: "VS Code", cursor: "Cursor", zed: "Zed" } as const;

export type Editor = keyof typeof EDITORS;

export const DEFAULT_EDITOR: Editor = "code";

export const isEditor = (value: string | null): value is Editor => value !== null && Object.hasOwn(EDITORS, value);
