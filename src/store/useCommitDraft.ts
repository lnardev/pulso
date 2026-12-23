import { create } from "zustand";

/** What has been written and unticked for the next commit of a folder. */
export interface Draft {
  summary: string;
  description: string;
  /** What is unticked, so that a file that appears meanwhile starts ticked. */
  excluded: ReadonlySet<string>;
}

const EMPTY: Draft = { summary: "", description: "", excluded: new Set() };

interface CommitDrafts {
  /** By folder. Kept here so it outlives the panel that shows it. */
  drafts: Readonly<Record<string, Draft>>;
  edit: (root: string, change: Partial<Draft>) => void;
  /** Forgets the boxes of the files that are no longer among the changed ones. */
  prune: (root: string, paths: readonly string[]) => void;
  clear: (root: string) => void;
}

export const draftOf = ({ drafts }: CommitDrafts, root: string): Draft => drafts[root] ?? EMPTY;

export const useCommitDraft = create<CommitDrafts>()((set, get) => ({
  drafts: {},
  edit: (root, change) => set({ drafts: { ...get().drafts, [root]: { ...draftOf(get(), root), ...change } } }),
  prune: (root, paths) => {
    const { excluded } = draftOf(get(), root);
    const changed = new Set(paths);
    const kept = [...excluded].filter((path) => changed.has(path));
    if (kept.length < excluded.size) get().edit(root, { excluded: new Set(kept) });
  },
  clear: (root) => {
    const { [root]: _cleared, ...others } = get().drafts;
    set({ drafts: others });
  },
}));
