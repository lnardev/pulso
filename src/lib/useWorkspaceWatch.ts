import { useEffect } from "react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../store/useAppStore";
import { useGitStore } from "../store/useGitStore";
import { onFsChanged, watchWorkspace } from "./tauri";

/** The requests to watch go one after another, so the last one asked wins. */
let asked: Promise<unknown> = Promise.resolve();

/** Runs `work`, and once more after it if it was asked for while running. */
function oneAtATime(work: () => Promise<void>): () => Promise<void> {
  let running = false;
  let again = false;
  return async () => {
    again = true;
    if (running) return;
    running = true;
    while (again) {
      again = false;
      await work();
    }
    running = false;
  };
}

/** Keeps the files of every folder of the project in front, and the Git state of its own, up to date. */
export function useWorkspaceWatch(): void {
  // Its own folder first; none in Home.
  const paths = useAppStore(
    useShallow((state) => {
      const workspace = state.workspaces.find((entry) => entry.id === state.activeWorkspaceId);
      return workspace ? [workspace.path, ...(workspace.folders ?? [])] : [];
    }),
  );

  useEffect(() => {
    let current = true;
    const path = paths[0] ?? null;
    // Reading over an unfinished read would drop its answer, and under steady changes every one.
    const readGit = oneAtATime(async () => {
      if (current && path !== null) await useGitStore.getState().refresh(path);
    });
    const listening =
      path === null
        ? null
        : onFsChanged((root) => {
            if (!current || !paths.includes(root)) return;
            useAppStore.getState().diskChanged();
            if (root === path) void readGit();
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
  }, [paths]);
}
