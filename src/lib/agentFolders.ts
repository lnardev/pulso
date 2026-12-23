/** The agents that take more folders as an option when they start. */
export const FOLDER_AGENTS = [
  { name: "Claude", program: "claude", flag: "--add-dir" },
  { name: "Codex", program: "codex", flag: "--add-dir" },
  { name: "Gemini", program: "gemini", flag: "--include-directories" },
  { name: "Command Code", program: "commandcode", flag: "--add-dir" },
] as const;

export type FolderAgent = (typeof FOLDER_AGENTS)[number];

// A control character typed into a terminal is a key, even between quotes.
const CONTROLS = /[\u0000-\u001f\u007f-\u009f]/;
const typable = (folders: readonly string[]): boolean => !folders.some((folder) => CONTROLS.test(folder));

/** One literal argument of a POSIX shell. */
const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

/** The command that starts the agent with the extra folders, or `null` when one cannot be typed. */
export function launchCommand(agent: FolderAgent, folders: readonly string[]): string | null {
  return typable(folders) ? [agent.program, ...folders.map((folder) => `${agent.flag} ${quoted(folder)}`)].join(" ") : null;
}

/** What tells a running agent, whichever it is, where to work; `null` when a folder cannot be typed. */
export function folderNote(folders: readonly string[]): string | null {
  return typable(folders) ? `This workspace spans several folders, work across all of them: ${folders.map(quoted).join(" ")} ` : null;
}
