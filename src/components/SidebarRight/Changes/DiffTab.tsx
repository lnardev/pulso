import { type ChangeFilter, visibleChanges } from "../../../lib/changes";
import { useGitStore } from "../../../store/useGitStore";
import { DiffView } from "./DiffView";

/** Shows the diff of one file, reading the status that `ChangesView` keeps up to date. */
export function DiffTab({ root, path, filter }: { root: string; path: string; filter: ChangeFilter }) {
  const { cwd, status, error } = useGitStore();
  const current = cwd === root ? status : undefined;
  const found = current ? visibleChanges(current.files, filter).find((change) => change.file.path === path) : undefined;

  if (found) return <DiffView root={root} file={found.file} filter={filter} />;
  return <p className="break-words px-3 py-4 text-center text-sm text-muted">{current ? `${path} has no changes` : (error ?? "Loading changes…")}</p>;
}
