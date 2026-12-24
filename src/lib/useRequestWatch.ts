import { useEffect } from "react";
import { useBranchRequest } from "../store/useBranchRequest";

/** Branches that requests go into, not out of: asking about them would be a wasted call. */
const MAIN_BRANCHES: ReadonlySet<string> = new Set(["main", "master"]);

/** Keeps what is known of the request of a branch: read when the folder moves to it, and again on coming back to the window. */
export function useRequestWatch(path: string, branch: string | null): void {
  useEffect(() => {
    if (branch === null) return;
    const { load, see, refresh } = useBranchRequest.getState();
    see(path, branch);
    if (MAIN_BRANCHES.has(branch)) return;
    load(path, branch);
    const again = (): void => refresh(path, branch);
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [path, branch]);
}
