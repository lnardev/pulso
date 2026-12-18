import { type ChangeFilter, visibleChanges } from "../../../lib/changes";
import { useGitStore } from "../../../store/useGitStore";
import { DiffView } from "./DiffView";

/** The file whose diff was asked for, and the sides that were being looked at. */
export interface OpenedDiff {
  root: string;
  path: string;
  filter: ChangeFilter;
}

/** Shows the opened diff, reading the status that `ChangesView` keeps up to date. */
export function DiffTab({ root, opened, onBack }: { root: string; opened: OpenedDiff | null; onBack: () => void }) {
  const { cwd, status, error } = useGitStore();
  // A file opened in another workspace says nothing about this one.
  const wanted = opened?.root === root ? opened : null;
  const current = cwd === root ? status : undefined;
  const found = wanted && current ? visibleChanges(current.files, wanted.filter).find((change) => change.file.path === wanted.path) : undefined;

  if (wanted && found) return <DiffView root={root} file={found.file} filter={wanted.filter} onBack={onBack} />;

  let note = "Choose a file in Changes to see its diff";
  if (wanted) note = current ? `${wanted.path} has no changes` : (error ?? "Loading changes…");
  return <p className="break-words px-3 py-4 text-center text-sm text-muted">{note}</p>;
}
