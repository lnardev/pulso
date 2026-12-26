import type { Workspace } from "./tauri";

/** The project a worktree is listed under: there, not itself a worktree, and pinned alike. */
function projectOf(worktree: Workspace, visible: readonly Workspace[]): Workspace | undefined {
  return visible.find((entry) => entry.id === worktree.worktreeOf && !entry.worktreeOf && Boolean(entry.pinned) === Boolean(worktree.pinned));
}

/** Whether the sidebar lists it under its project rather than on the first level. */
export function isNested(workspace: Workspace, workspaces: readonly Workspace[]): boolean {
  return projectOf(workspace, workspaces.filter((entry) => !entry.archived)) !== undefined;
}

/** The workspaces the sidebar lists, as it lists them: the pinned ones first, each followed by its worktrees. */
export function inSidebarOrder(workspaces: Workspace[]): Workspace[] {
  const visible = workspaces.filter((workspace) => !workspace.archived);
  const grouped = visible
    .filter((workspace) => !projectOf(workspace, visible))
    .flatMap((project) => [project, ...visible.filter((workspace) => projectOf(workspace, visible) === project)]);
  return [...grouped.filter((workspace) => workspace.pinned), ...grouped.filter((workspace) => !workspace.pinned)];
}
