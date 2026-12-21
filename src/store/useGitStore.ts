import { create } from "zustand";
import { type GitStatus, gitCheckoutBranch, gitStatus } from "../lib/tauri";

/** A branch switch of one folder: still running, or why it failed. */
export interface BranchSwitch {
  running: boolean;
  error: string | null;
}

/** A Git action of one folder: still running, or what git answered. */
export interface GitRun {
  running: boolean;
  output: string | null;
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
  switchBranch: (cwd: string, branch: string, create: boolean, leave: boolean) => Promise<void>;
  dismissSwitchError: (cwd: string) => void;
  /** By folder, like the switches. */
  runs: Readonly<Record<string, GitRun>>;
  /** Runs one action at a time per folder; `true` when it succeeded. */
  run: (cwd: string, action: () => Promise<string>) => Promise<boolean>;
  dismissRun: (cwd: string) => void;
}

/** Whether git is already changing that folder. */
export const isBusy = ({ runs, switches }: GitState, cwd: string): boolean =>
  (runs[cwd]?.running ?? false) || (switches[cwd]?.running ?? false);

/** How an action ended. */
async function settle(action: () => Promise<string>): Promise<GitRun> {
  try {
    return { running: false, output: await action(), error: null };
  } catch (failure) {
    return { running: false, output: null, error: String(failure) };
  }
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
  switchBranch: async (cwd, branch, create, leave) => {
    if (isBusy(get(), cwd)) return;
    const record = (state: BranchSwitch): void => set({ switches: { ...get().switches, [cwd]: state } });
    record({ running: true, error: null });
    try {
      await gitCheckoutBranch(cwd, branch, create, leave);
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
  runs: {},
  run: async (cwd, action) => {
    if (isBusy(get(), cwd)) return false;
    const record = (state: GitRun): void => set({ runs: { ...get().runs, [cwd]: state } });
    record({ running: true, output: null, error: null });
    const ended = await settle(action);
    // A failed action may still have changed something, as a merge with conflicts does.
    // Read before the folder is free again, so nothing already done is offered twice.
    if (get().cwd === cwd) await get().refresh(cwd);
    record(ended);
    return ended.error === null;
  },
  dismissRun: (cwd) => {
    const { [cwd]: _dismissed, ...others } = get().runs;
    set({ runs: others });
  },
}));
