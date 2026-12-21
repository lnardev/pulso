import { useAppStore } from "../store/useAppStore";
import type { DiffLine } from "./changes";
import { ptyWrite } from "./tauri";

const SHOWN_CODE = 80;

/** What a comment on a line of a diff says to a reader who cannot see the diff: where it is, what is there, and the comment. One line, so that it can wait in a prompt. */
export function commentText(path: string, line: DiffLine, comment: string): string {
  const removed = line.kind === "del";
  const kind = line.kind === "add" ? " (added)" : removed ? " (removed)" : "";
  const code = line.text.slice(1).trim();
  const shown = code.length > SHOWN_CODE ? `${code.slice(0, SHOWN_CODE)}…` : code;
  return `${path}:${removed ? line.oldNo : line.newNo}${kind} \`${shown}\` ${comment.trim().replace(/\s+/g, " ")}`;
}

/** Types the text into the terminal of the workspace, as the user would, without pressing Enter. Answers why it could not, or `null`. */
export async function sendToTerminal(text: string): Promise<string | null> {
  const { tabs, activeTabId, activeWorkspaceId } = useAppStore.getState();
  const running = (tab: (typeof tabs)[number]): boolean => tab.sessionId !== null && !tab.exited;
  const tab = tabs.find((entry) => entry.id === activeTabId) ?? tabs.find((entry) => entry.workspaceId === activeWorkspaceId && running(entry));
  if (!tab || !tab.sessionId || tab.exited) return "There is no terminal running to send it to. Open one first.";
  try {
    await ptyWrite(tab.sessionId, text);
    return null;
  } catch (failure) {
    return `Could not write to the terminal: ${String(failure)}`;
  }
}
