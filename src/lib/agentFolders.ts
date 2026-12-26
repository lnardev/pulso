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

/** One literal argument of sh, zsh or fish: fish reads `'` and `\` as escapable even between single quotes. */
const quoted = (text: string): string => `'${text.replace(/['\\]/g, (escaped) => `'\\${escaped}'`)}'`;

/** A folder as an agent reads it in a message: no shell does, so its backslashes stay. */
const named = (folder: string): string => `'${folder.replaceAll("'", `'\\''`)}'`;

/** A line typed before the shell reads it is cut at 1024 bytes on macOS. */
const LONGEST_LINE = 1000;

/** `text` as an argument claude can only take for a prompt. */
function message(text: string, options: boolean): string {
  // A lone word could name one of its commands, and a space keeps it from doing so.
  const said = quoted(/\s/.test(text) ? text : `${text} `);
  // After `--` nothing is an option, nor one more folder of the flag before.
  return options || text.startsWith("-") ? `-- ${said}` : said;
}

/**
 * The command that starts the agent with the extra folders and, for Claude, a
 * first message; `null` when it cannot be typed.
 */
export function launchCommand(agent: FolderAgent, folders: readonly string[], instruction?: string): string | null {
  const said = agent.program === "claude" ? instruction : undefined;
  if (!typable(said === undefined ? folders : [...folders, said])) return null;
  const parts = [agent.program, ...folders.map((folder) => `${agent.flag} ${quoted(folder)}`)];
  if (said === undefined) return parts.join(" ");
  const command = [...parts, message(said, folders.length > 0)].join(" ");
  return new TextEncoder().encode(command).length > LONGEST_LINE ? null : command;
}

/** What tells a running agent, whichever it is, where to work; `null` when a folder cannot be typed. */
export function folderNote(folders: readonly string[]): string | null {
  return typable(folders) ? `This workspace spans several folders, work across all of them: ${folders.map(named).join(" ")} ` : null;
}
