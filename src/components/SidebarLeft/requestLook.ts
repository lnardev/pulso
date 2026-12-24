import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, type LucideIcon } from "lucide-react";
import type { PullRequest } from "../../lib/tauri";

/** How a request is told at a glance by how it stands. */
export function requestLook({ state, draft }: PullRequest): { word: string; Icon: LucideIcon; color: string } {
  if (state === "merged") return { word: "merged", Icon: GitMerge, color: "text-violet-400" };
  if (state === "closed") return { word: "closed", Icon: GitPullRequestClosed, color: "text-red-400" };
  if (draft) return { word: "draft", Icon: GitPullRequestDraft, color: "text-muted" };
  return { word: "open", Icon: GitPullRequest, color: "text-green-400" };
}
