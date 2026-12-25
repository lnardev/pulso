import type { Workspace } from "./tauri";

/** The workspaces the sidebar lists, as it lists them: the pinned ones first. */
export function inSidebarOrder(workspaces: Workspace[]): Workspace[] {
  const visible = workspaces.filter((workspace) => !workspace.archived);
  return [...visible.filter((workspace) => workspace.pinned), ...visible.filter((workspace) => !workspace.pinned)];
}
