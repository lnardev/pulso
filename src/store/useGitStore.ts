import { create } from "zustand";
import { type GitStatus, gitCheckoutBranch, gitStatus } from "../lib/tauri";

/** A branch switch of one folder: still running, or why it failed. */
export interface BranchSwitch {
  running: boolean;
  error: string | null;
}

interface GitState {
  /** The folder the status belongs to. */
  cwd: string | null;
  /** `undefined` while loading, `null` outside a repository. */
  status: GitStatus | null | undefined;
  error: string | null;
  refresh: (cwd: string) => Promise<void>;
  /** By folder. Kept here so it outlives the picker that started it. */
  switches: Readonly<Record<string, BranchSwitch>>;
  switchBranch: (cwd: string, branch: string, create: boolean) => Promise<void>;
  dismissSwitchError: (cwd: string) => void;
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
  switches: {},
  switchBranch: async (cwd, branch, create) => {
    if (get().switches[cwd]?.running) return;
    const record = (state: BranchSwitch): void => set({ switches: { ...get().switches, [cwd]: state } });
    record({ running: true, error: null });
    try {
      await gitCheckoutBranch(cwd, branch, create);
      record({ running: false, error: null });
    } catch (failure) {
      record({ running: false, error: String(failure) });
    }
    // Even a failed switch may have moved the head, through a hook. Another folder's status stays.
    if (get().cwd === cwd) await get().refresh(cwd);
  },
  dismissSwitchError: (cwd) => {
    const current = get().switches[cwd];
    if (current?.error) set({ switches: { ...get().switches, [cwd]: { ...current, error: null } } });
  },
}));
