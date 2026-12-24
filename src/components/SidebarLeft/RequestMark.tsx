import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, type LucideIcon } from "lucide-react";
import { useEffect } from "react";
import type { PullRequest } from "../../lib/tauri";
import { requestKey, useBranchRequest } from "../../store/useBranchRequest";
import { MARK, NOUN } from "../SidebarRight/PullRequest/words";

/** Branches that requests go into, not out of: asking about them would be a wasted call. */
const MAIN_BRANCHES: ReadonlySet<string> = new Set(["main", "master"]);

function requestLook({ state, draft }: PullRequest): { word: string; Icon: LucideIcon; color: string } {
  if (state === "merged") return { word: "merged", Icon: GitMerge, color: "text-violet-400" };
  if (state === "closed") return { word: "closed", Icon: GitPullRequestClosed, color: "text-red-400" };
  if (draft) return { word: "draft", Icon: GitPullRequestDraft, color: "text-muted" };
  return { word: "open", Icon: GitPullRequest, color: "text-green-400" };
}

/** How the request of the branch of a project stands, if it has one. */
export function RequestMark({ path, branch }: { path: string; branch: string }) {
  const view = useBranchRequest((state) => state.reads[requestKey(path, branch)]?.view);

  // Read when the folder moves to the branch, and again on coming back to the window.
  useEffect(() => {
    if (MAIN_BRANCHES.has(branch)) return;
    const { load, refresh } = useBranchRequest.getState();
    load(path, branch);
    const again = (): void => refresh(path, branch);
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [path, branch]);

  if (!view?.request) return null;
  const { word, Icon, color } = requestLook(view.request);
  const noun = NOUN[view.provider];
  const label = `${noun.charAt(0).toUpperCase()}${noun.slice(1)} ${MARK[view.provider]}${view.request.number}, ${word}`;

  return (
    <span role="img" aria-label={label} title={label} className={`ml-auto shrink-0 ${color}`}>
      <Icon size={12} aria-hidden />
    </span>
  );
}
