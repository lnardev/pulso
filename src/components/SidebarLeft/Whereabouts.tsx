import { Folder, GitBranch } from "lucide-react";
import { useEffect, useState } from "react";
import { homePath } from "../../lib/paths";
import { homeDir } from "../../lib/tauri";
import { useBranch } from "../../lib/useBranch";
import { RequestMark } from "./RequestMark";

/** The home directory, empty until it is known. */
function useHome(): string {
  const [home, setHome] = useState("");
  useEffect(() => {
    // Without it the folder is written in full.
    void homeDir().then(setHome, () => {});
  }, []);
  return home;
}

/** The branch and folder of a project, small under its name. A click there chooses it too. */
export function Whereabouts({ path, onChoose }: { path: string; onChoose: () => void }) {
  const branch = useBranch(path);
  const folder = homePath(useHome(), path);

  return (
    <div className="flex flex-col gap-0.5 pb-1.5 pl-7 pr-2 text-[11px] leading-4 text-muted opacity-75" onClick={onChoose}>
      {branch && (
        <p className="flex items-center gap-1.5" title={branch}>
          <GitBranch size={10} aria-hidden className="shrink-0" />
          <span className="truncate">{branch}</span>
          <RequestMark path={path} branch={branch} />
        </p>
      )}
      <p className="flex items-center gap-1.5">
        <Folder size={10} aria-hidden className="shrink-0" />
        <span className="truncate">{folder}</span>
      </p>
    </div>
  );
}

/** Whether a worktree called `name` already says its branch: its folder is named after it. */
const saidBy = (name: string, branch: string): boolean => branch.replace(/[^\p{L}\p{N}._-]/gu, "-") === name;

/** Under a worktree, only what its name does not say: another branch, and its request. */
export function WorktreeWhereabouts({ path, name, onChoose }: { path: string; name: string; onChoose: () => void }) {
  const branch = useBranch(path);
  if (!branch) return null;
  return (
    <div className="flex items-center gap-1.5 pl-7 pr-2 text-[11px] leading-4 text-muted opacity-75" onClick={onChoose}>
      {!saidBy(name, branch) && (
        <span className="truncate pb-1" title={branch}>
          {branch}
        </span>
      )}
      <RequestMark path={path} branch={branch} />
    </div>
  );
}
