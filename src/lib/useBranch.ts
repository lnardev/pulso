import { useEffect, useState } from "react";
import { useAppStore } from "../store/useAppStore";
import { useGitStore } from "../store/useGitStore";
import { gitBranch } from "./tauri";

/** The reads under way, so that all who ask about a folder at once share one. */
const reading = new Map<string, Promise<string>>();

function readBranch(path: string): Promise<string> {
  const under = reading.get(path);
  if (under) return under;
  const read = gitBranch(path).finally(() => reading.delete(path));
  reading.set(path, read);
  return read;
}

/** The branch checked out in `path`, `null` outside a repository. Read without polling. */
export function useBranch(path: string): string | null {
  // Choosing another project is when its branch, and that of the one left, may be out of date.
  const front = useAppStore((state) => state.activeWorkspaceId);
  const [read, setRead] = useState<string | null>(null);

  // The repository being watched is told of a switch as it happens. Only what arrives
  // from now on counts: a status kept from before may be older than what is read here.
  useEffect(
    () =>
      useGitStore.subscribe((state, before) => {
        if (state.cwd === path && state.status && state.status !== before.status) setRead(state.status.branch);
      }),
    [path],
  );

  useEffect(() => {
    let current = true;
    const keep = (branch: string | null): void => {
      if (current) setRead(branch);
    };
    const look = (): void => void readBranch(path).then(keep, () => keep(null));
    look();
    window.addEventListener("focus", look);
    return () => {
      current = false;
      window.removeEventListener("focus", look);
    };
  }, [path, front]);

  return read;
}
