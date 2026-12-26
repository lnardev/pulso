import { useMemo } from "react";
import { activeRoot, useAppStore } from "../../store/useAppStore";
import { useGitStore } from "../../store/useGitStore";
import { useRepoStatuses } from "./RepoPicker";

/** The repositories of the workspace in front, and how many files have changes not yet committed. */
export function useInspectorData() {
  const workspace = useAppStore((state) => state.workspaces.find((entry) => entry.id === state.activeWorkspaceId));
  const root = useAppStore((state) => (workspace ? activeRoot(workspace, state.repos) : null));
  // None to choose between with a single folder, and nothing extra to read.
  const folders = useMemo(() => (workspace?.folders?.length ? [workspace.path, ...workspace.folders] : []), [workspace]);
  const statuses = useRepoStatuses(folders, root);
  // Read by the Git button of the header, which is always there.
  const own = useGitStore((state) => (state.cwd === root ? (state.status?.files.length ?? 0) : 0));
  const changed = folders.length > 0 ? folders.reduce((sum, folder) => sum + (statuses[folder]?.files.length ?? 0), 0) : own;
  return { workspace, root, folders, statuses, changed };
}
