import { confirmAndArchive } from "../../lib/confirmAndArchive";
import { gitPull, gitPullAndPush, gitPush, gitUpdateFromMain, type Workspace } from "../../lib/tauri";
import { useGitStore } from "../../store/useGitStore";

const ITEM = "w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-hover";

/** What needs a window first. */
const DIALOGS = [
  { label: "Merge locally…", kind: "merge" },
  { label: "Create PR…", kind: "pr" },
] as const;

const ACTIONS = [
  { label: "Pull", action: gitPull },
  { label: "Push", action: gitPush },
  { label: "Pull and push", action: gitPullAndPush },
  { label: "Update from main", action: gitUpdateFromMain },
];

interface Props {
  workspace: Workspace;
  onClose: () => void;
  onDialog: (kind: (typeof DIALOGS)[number]["kind"]) => void;
}

export function GitMenu({ workspace, onClose, onDialog }: Props) {
  const run = useGitStore((state) => state.run);
  const { id, name, path } = workspace;
  const choose = (task: () => unknown) => (): void => {
    onClose();
    void task();
  };

  return (
    <div role="menu" aria-label="Git actions" className="absolute right-0 top-full z-20 mt-1 w-52 rounded-md border border-border bg-surface p-1 shadow-lg">
      {ACTIONS.map(({ label, action }) => (
        <button key={label} type="button" role="menuitem" className={ITEM} onClick={choose(() => run(path, () => action(path)))}>
          {label}
        </button>
      ))}
      {DIALOGS.map(({ label, kind }) => (
        <button key={kind} type="button" role="menuitem" className={ITEM} onClick={choose(() => onDialog(kind))}>
          {label}
        </button>
      ))}
      <hr className="my-1 border-border" />
      <button type="button" role="menuitem" className={ITEM} onClick={choose(() => confirmAndArchive(id, name))}>
        Archive workspace
      </button>
    </div>
  );
}
