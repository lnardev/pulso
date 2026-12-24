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
  /** When each one was asked for last, in milliseconds. */
  askedAt: Readonly<Record<string, number>>;
  /** By folder, the branch asked about last. */
  current: Readonly<Record<string, string>>;
  /** By folder, the branch the sidebar last found it on, asked about or not. */
  seen: Readonly<Record<string, string>>;
  /** Asks only when the folder has moved to another branch. */
  load: (root: string, branch: string) => void;
  /** Asks again; the last answer stays on show meanwhile. */
  reload: (root: string, branch: string) => Promise<void>;
  /** Asks again only when the last answer is old, however many ask for it. */
  refresh: (root: string, branch: string) => void;
  /** Records the branch the folder is on. */
  see: (root: string, branch: string) => void;
}

async function ask(root: string): Promise<BranchRequest> {
  try {
    return { view: await prCurrent(root), error: null };
  } catch (failure) {
    return { view: null, error: String(failure) };
  }
}

/** The least time before the service is asked again on coming back to the window. */
const STALE_MS = 5 * 60_000;

export const useBranchRequest = create<BranchRequests>()((set, get) => ({
  reads: {},
  asked: {},
  askedAt: {},
  current: {},
  seen: {},
  load: (root, branch) => {
    if (get().current[root] !== branch) void get().reload(root, branch);
  },
  reload: async (root, branch) => {
    const key = requestKey(root, branch);
    const turn = (get().asked[key] ?? 0) + 1;
    set({ asked: { ...get().asked, [key]: turn }, askedAt: { ...get().askedAt, [key]: Date.now() }, current: { ...get().current, [root]: branch } });
    const read = await ask(root);
    if (get().asked[key] !== turn) return;
    // A failure says nothing about the request, so what was known of it stays.
    const view = read.view ?? get().reads[key]?.view ?? null;
    set({ reads: { ...get().reads, [key]: { view, error: read.error } } });
  },
  refresh: (root, branch) => {
    if (Date.now() - (get().askedAt[requestKey(root, branch)] ?? 0) >= STALE_MS) void get().reload(root, branch);
  },
  see: (root, branch) => {
    if (get().seen[root] !== branch) set({ seen: { ...get().seen, [root]: branch } });
  },
}));
