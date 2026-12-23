import { create } from "zustand";
import { type PrView, prCurrent } from "../lib/tauri";

/** What the service answered about the request of a branch, or why it could not be asked. */
export interface BranchRequest {
  view: PrView | null;
  error: string | null;
}

/** A branch of a folder, as the key of its request. */
export const requestKey = (root: string, branch: string): string => `${root}\n${branch}`;

interface BranchRequests {
  /** By folder and branch. Kept here so that each view does not ask the service again. */
  reads: Readonly<Record<string, BranchRequest>>;
  /** How many times each one has been asked for, so that only the latest answer is kept. */
  asked: Readonly<Record<string, number>>;
  /** By folder, the branch asked about last. */
  current: Readonly<Record<string, string>>;
  /** Asks only when the folder has moved to another branch. */
  load: (root: string, branch: string) => void;
  /** Asks again; the last answer stays on show meanwhile. */
  reload: (root: string, branch: string) => Promise<void>;
}

async function ask(root: string): Promise<BranchRequest> {
  try {
    return { view: await prCurrent(root), error: null };
  } catch (failure) {
    return { view: null, error: String(failure) };
  }
}

export const useBranchRequest = create<BranchRequests>()((set, get) => ({
  reads: {},
  asked: {},
  current: {},
  load: (root, branch) => {
    if (get().current[root] !== branch) void get().reload(root, branch);
  },
  reload: async (root, branch) => {
    const key = requestKey(root, branch);
    const turn = (get().asked[key] ?? 0) + 1;
    set({ asked: { ...get().asked, [key]: turn }, current: { ...get().current, [root]: branch } });
    const read = await ask(root);
    if (get().asked[key] === turn) set({ reads: { ...get().reads, [key]: read } });
  },
}));
