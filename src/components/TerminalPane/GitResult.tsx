import { useRef } from "react";
import { useDismiss } from "../../lib/useDismiss";
import { useGitStore } from "../../store/useGitStore";

/** How much of git's answer is shown when all went well. */
const LINES = 8;

/** What git said about the last action: its last lines, or the whole error. */
export function GitResult({ folder }: { folder: string }) {
  const result = useGitStore((state) => state.runs[folder]);
  const dismiss = useGitStore((state) => state.dismissRun);
  const wrapper = useRef<HTMLDivElement>(null);
  const shown = result !== undefined && !result.running;
  const error = result?.error ?? null;
  // An error stays: its message may be needed while typing in the terminal.
  useDismiss(wrapper, shown && error === null, () => dismiss(folder));

  if (!shown) return null;

  return (
    <div ref={wrapper} className="absolute right-0 top-full z-20 mt-1 w-96 max-w-[70vw] rounded-md border border-border bg-surface p-2 shadow-lg">
      <pre
        role={error ? "alert" : "status"}
        // The address of a new pull request is there to be copied.
        className={`max-h-64 select-text overflow-auto whitespace-pre-wrap break-words font-mono text-xs ${error ? "text-red-400" : "text-muted"}`}
      >
        {error ?? (result.output?.split("\n").slice(-LINES).join("\n") || "Done")}
      </pre>
      <button type="button" className="mt-2 rounded-md border border-border px-2 py-0.5 text-xs hover:bg-hover" onClick={() => dismiss(folder)}>
        Dismiss
      </button>
    </div>
  );
}
