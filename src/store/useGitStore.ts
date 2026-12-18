import { create } from "zustand";
import { type GitStatus, gitStatus } from "../lib/tauri";

interface GitState {
  /** The folder the status belongs to. */
  cwd: string | null;
  /** `undefined` while loading, `null` outside a repository. */
  status: GitStatus | null | undefined;
  error: string | null;
  refresh: (cwd: string) => Promise<void>;
}

/** Numbers each request, so that only the answer to the latest one is kept. */
let latest = 0;

export const useGitStore = create<GitState>()((set, get) => ({
  cwd: null,
  status: undefined,
  error: null,
  refresh: async (cwd) => {
    const request = ++latest;
    if (get().cwd !== cwd) set({ cwd, status: undefined, error: null });
    try {
      const status = await gitStatus(cwd);
      if (request === latest) set({ status, error: null });
    } catch (failure) {
      if (request === latest) set({ error: String(failure) });
    }
  },
}));
