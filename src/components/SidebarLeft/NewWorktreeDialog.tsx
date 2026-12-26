import { type FormEvent, useState } from "react";
import { FOLDER_AGENTS, launchCommand } from "../../lib/agentFolders";
import { openWorktree } from "../../lib/openProject";
import { gitWorktreeCreate, type Workspace } from "../../lib/tauri";
import { useBranches } from "../../lib/useBranches";
import { useAppStore } from "../../store/useAppStore";
import { BUTTON, Modal } from "../TerminalPane/Modal";

const FIELD = "rounded-md border border-border bg-surface p-2 text-sm text-fg";

interface Props {
  workspace: Workspace;
  onClose: () => void;
  /** What the new branch is proposed as. */
  initialBranch?: string;
  /** What Claude, then the agent proposed, is told first. */
  instruction?: string;
  /** Called once it exists, before closing. */
  onCreated?: () => void;
}

/** Asks for the new branch, what it starts from and who works on it. */
export function NewWorktreeDialog({ workspace, onClose, initialBranch = "", instruction, onCreated }: Props) {
  const { branches, error } = useBranches(workspace.path);
  const [branch, setBranch] = useState(initialBranch);
  const [chosenBase, setBase] = useState("");
  // The commands are written for a POSIX shell, which Windows does not start.
  const agents = navigator.userAgent.includes("Windows") ? [] : FOLDER_AGENTS;
  const [program, setProgram] = useState(instruction === undefined || agents.length === 0 ? "" : "claude");
  const [creating, setCreating] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const base = chosenBase || (branches?.current ?? "");
  const listed = branches ? [...branches.local, ...branches.remote] : [];
  // A detached head is on no branch, and can still be the starting point.
  const bases = branches && !listed.includes(branches.current) ? [branches.current, ...listed] : listed;
  const failure = refusal ?? error;

  const create = (event: FormEvent): void => {
    event.preventDefault();
    setCreating(true);
    setRefusal(null);
    gitWorktreeCreate(workspace.path, branch.trim(), base)
      .then(({ path, warning }) => {
        const agent = agents.find((entry) => entry.program === program);
        const command = agent ? launchCommand(agent, [], instruction) : undefined;
        openWorktree(path, workspace.worktreeOf ?? workspace.id, command ?? undefined);
        const { setNotice } = useAppStore.getState();
        if (command === null) setNotice("The task was not sent to Claude: it has control characters or is too long.");
        if (instruction !== undefined && agents.length === 0) setNotice("The task was not sent: no agent is started on Windows.");
        if (warning !== null) setNotice(`The worktree was created, but git reported a failure. ${warning}`);
        onCreated?.();
        onClose();
      })
      .catch((reason: unknown) => {
        setRefusal(String(reason));
        setCreating(false);
      });
  };

  return (
    <Modal title="New worktree" onClose={onClose} locked={creating}>
      <form className="flex flex-col gap-3" onSubmit={create}>
        <label className="flex flex-col gap-1 text-sm text-muted">
          New branch
          <input autoFocus className={FIELD} value={branch} spellCheck={false} autoCapitalize="off" autoCorrect="off" onChange={(event) => setBranch(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-sm text-muted">
          Base branch
          <select className={FIELD} value={base} onChange={(event) => setBase(event.target.value)}>
            {bases.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {agents.length > 0 && (
          <label className="flex flex-col gap-1 text-sm text-muted">
            Agent
            <select className={FIELD} value={program} onChange={(event) => setProgram(event.target.value)}>
              <option value="">None</option>
              {agents.map((agent) => (
                <option key={agent.program} value={agent.program}>
                  {agent.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {instruction !== undefined && program === "claude" && <p className="text-xs text-muted">Claude starts with the task as its first message.</p>}
        <p className="text-xs text-muted">A new folder beside the repository. Ignored files such as .env and node_modules are not copied.</p>
        {failure && (
          <p role="alert" className="select-text whitespace-pre-wrap break-words text-xs text-red-400">
            {failure}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className={BUTTON} disabled={creating} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={BUTTON} disabled={creating || branch.trim() === "" || base === ""}>
            {creating ? "Creating…" : "Create worktree"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
