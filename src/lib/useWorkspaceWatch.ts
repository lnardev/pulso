import { useEffect } from "react";
import { useShallow } from "zustand/react/shallow";
import { oneAtATime } from "./oneAtATime";
import { activeRoot, useAppStore } from "../store/useAppStore";
import { useGitStore } from "../store/useGitStore";
import { onFsChanged, watchWorkspace } from "./tauri";

/** The requests to watch go one after another, so the last one asked wins. */
let asked: Promise<unknown> = Promise.resolve();

/** Keeps the files of every folder of the project in front, and the Git state of the chosen one, up to date. */
export function useWorkspaceWatch(): void {
  // Its own folder first; none in Home.
  const paths = useAppStore(
    useShallow((state) => {
      const workspace = state.workspaces.find((entry) => entry.id === state.activeWorkspaceId);
      return workspace ? [workspace.path, ...(workspace.folders ?? [])] : [];
    }),
  );

  const repo = useAppStore((state) => {
    const workspace = state.workspaces.find((entry) => entry.id === state.activeWorkspaceId);
    return workspace ? activeRoot(workspace, state.repos) : null;
  });

  useEffect(() => {
    let current = true;
    // Reading over an unfinished read would drop its answer, and under steady changes every one.
    const readGit = oneAtATime(async () => {
      if (current && repo !== null) await useGitStore.getState().refresh(repo);
    });
    const listening =
      repo === null
        ? null
        : onFsChanged((root) => {
            if (!current || !paths.includes(root)) return;
            useAppStore.getState().diskChanged();
            if (root === repo) void readGit();
          });
    // Listening first, so that no change goes by unheard.
    asked = asked
      .then(() => listening)
      .then(() => watchWorkspace(paths))
      .catch((error: unknown) => console.warn(`Changes will not show by themselves. ${String(error)}`));
    return () => {
      current = false;
      // A failure to listen is already reported above.
      void listening?.then((stop) => stop()).catch(() => {});
    };
  }, [paths, repo]);
}
