import { terminalInView } from "../store/arrange";
import { useAppStore } from "../store/useAppStore";
import type { DiffLine } from "./changes";
import { ptyWrite } from "./tauri";

const SHOWN_CODE = 80;
// A control character typed into a terminal is a key: Enter, Escape, Ctrl+C.
const CONTROLS = /[\u0000-\u001f\u007f-\u009f]/g;
const plain = (text: string): string => text.replace(CONTROLS, " ").replace(/\s+/g, " ").trim();

/** What a comment on a line of a diff says to a reader who cannot see the diff: where it is, what is there, and the comment. One line of plain text, so that it can wait in a prompt. */
export function commentText(path: string, line: DiffLine, comment: string): string {
  const removed = line.kind === "del";
  const kind = line.kind === "add" ? " (added)" : removed ? " (removed)" : "";
  const letters = Array.from(plain(line.text.slice(1)));
  const code = letters.length > SHOWN_CODE ? `${letters.slice(0, SHOWN_CODE).join("")}…` : letters.join("");
  // A fence longer than any run of backticks in the code, so that the comment is told apart.
  const run = Math.max(0, ...(code.match(/`+/g) ?? []).map((ticks) => ticks.length));
  const fence = "`".repeat(run + 1);
  const quoted = run > 0 ? `${fence} ${code} ${fence}` : `${fence}${code}${fence}`;
  return `${plain(path)}:${removed ? line.oldNo : line.newNo}${kind} ${quoted} ${plain(comment)}`;
}

/** How a comment names a file: from its repository's top when that is the workspace's own folder, where the agent starts, else by its whole path. `prefix` is where `root` is inside its repository. */
export function commentPath(main: string, root: string, prefix: string, path: string): string {
  if (root === main) return path;
  const folder = `${root.replace(/\/+$/, "")}/`;
  return `${folder.slice(0, folder.length - prefix.length)}${path}`;
}

/** Types the text into the terminal of the workspace, as the user would, without pressing Enter. Answers why it could not, or `null`. */
export async function sendToTerminal(text: string): Promise<string | null> {
  const state = useAppStore.getState();
  const { tabs, activeWorkspaceId } = state;
  const inView = terminalInView(state);
  const running = (tab: (typeof tabs)[number]): boolean => tab.sessionId !== null && !tab.exited;
  // The one on view if it is running, else any running one of the workspace.
  const tab = tabs.find((entry) => entry.id === inView && running(entry)) ?? tabs.find((entry) => entry.workspaceId === activeWorkspaceId && running(entry));
  if (!tab || !tab.sessionId) return "There is no terminal running to send it to. Open one first.";
  try {
    await ptyWrite(tab.sessionId, text);
    return null;
  } catch (failure) {
    return `Could not write to the terminal: ${String(failure)}`;
  }
}
