import { useState } from "react";
import { gitMergeLocally } from "../../lib/tauri";
import { useBranches } from "../../lib/useBranches";
import { useGitStore } from "../../store/useGitStore";
import { BUTTON, Modal } from "./Modal";

interface Props {
  folder: string;
  current: string;
  onClose: () => void;
}

/** Picks the branch to merge into the current one; the header shows what git says. */
export function MergeDialog({ folder, current, onClose }: Props) {
  const run = useGitStore((state) => state.run);
  const { branches, error } = useBranches(folder);
  const [branch, setBranch] = useState("");
  const names = branches ? [...branches.local, ...branches.remote].filter((name) => name !== current) : [];
  const merge = (): void => {
    onClose();
    void run(folder, () => gitMergeLocally(folder, branch));
  };

  return (
    <Modal title="Merge locally" onClose={onClose}>
      {error && (
        <p role="alert" className="break-words text-xs text-red-400">
          {error}
        </p>
      )}
      <p className="text-sm text-muted">Into {current}</p>
      <BranchSelect label={`Branch to merge into ${current}`} names={names} branch={branch} onChange={setBranch} />
      <div className="flex justify-end gap-2">
        <button type="button" className={BUTTON} onClick={onClose}>
          Cancel
        </button>
        <button type="button" className={BUTTON} disabled={branch === ""} onClick={merge}>
          Merge
        </button>
      </div>
    </Modal>
  );
}

interface SelectProps {
  label: string;
  names: string[];
  branch: string;
  onChange: (branch: string) => void;
}

function BranchSelect({ label, names, branch, onChange }: SelectProps) {
  return (
    <select
      autoFocus
      aria-label={label}
      className="rounded-md border border-border bg-surface p-2 text-sm"
      value={branch}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">Choose a branch</option>
      {names.map((name) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </select>
  );
}
