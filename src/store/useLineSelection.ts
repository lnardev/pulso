import { create } from "zustand";
import type { PartialFile } from "../lib/tauri";

/** The changed lines of one file's diff, and those left out of the commit. */
export interface Picked {
  /** The diff the lines were numbered from. */
  diff: string;
  total: number;
  skipped: ReadonlySet<number>;
}

/** A file of a folder, as the key of its choice. */
export const pickKey = (root: string, path: string): string => `${root}\0${path}`;

interface LineSelection {
  picks: Readonly<Record<string, Picked>>;
  /** Called with the diff on view: a different diff than the one the choice was made on starts over. */
  show: (root: string, path: string, diff: string, total: number) => void;
  /** Leaves the lines out, or puts them back if all were already left out; as GitHub Desktop does with a hunk. */
  toggle: (root: string, path: string, ids: readonly number[]) => void;
  /** Puts back every line of those files. */
  restore: (root: string, paths: readonly string[]) => void;
  clear: (root: string) => void;
}

export const useLineSelection = create<LineSelection>()((set, get) => ({
  picks: {},
  show: (root, path, diff, total) => {
    const key = pickKey(root, path);
    if (get().picks[key]?.diff === diff) return;
    set({ picks: { ...get().picks, [key]: { diff, total, skipped: new Set() } } });
  },
  toggle: (root, path, ids) => {
    const key = pickKey(root, path);
    const current = get().picks[key];
    if (!current) return;
    const skipped = new Set(current.skipped);
    const allChosen = ids.every((id) => !skipped.has(id));
    for (const id of ids) {
      if (allChosen) skipped.add(id);
      else skipped.delete(id);
    }
    set({ picks: { ...get().picks, [key]: { ...current, skipped } } });
  },
  restore: (root, paths) => {
    const picks = { ...get().picks };
    for (const path of paths) {
      const key = pickKey(root, path);
      if (picks[key]) picks[key] = { ...picks[key], skipped: new Set() };
    }
    set({ picks });
  },
  clear: (root) => {
    const kept = Object.entries(get().picks).filter(([key]) => !key.startsWith(`${root}\0`));
    set({ picks: Object.fromEntries(kept) });
  },
}));

/**
 * Of `paths`, the files with only some of their lines chosen, ready to send with a commit,
 * and those with none: they are left out of it.
 */
export function chosenLines(picks: Readonly<Record<string, Picked>>, root: string, paths: readonly string[]): { partial: PartialFile[]; none: string[] } {
  const partial: PartialFile[] = [];
  const none: string[] = [];
  for (const path of paths) {
    const picked = picks[pickKey(root, path)];
    if (!picked || picked.skipped.size === 0) continue;
    if (picked.skipped.size >= picked.total) none.push(path);
    else partial.push({ path, diff: picked.diff, skipped: [...picked.skipped].sort((a, b) => a - b) });
  }
  return { partial, none };
}
