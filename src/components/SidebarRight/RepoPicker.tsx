import { Check, ChevronDown, Folder, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { oneAtATime } from "../../lib/oneAtATime";
import { baseName } from "../../lib/paths";
import { type GitStatus, gitStatus } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";
import { useGitStore } from "../../store/useGitStore";
import { ContextMenu, MenuItem } from "../ContextMenu";

/** By folder; `null` outside a repository, absent until it has been read. */
export type RepoStatuses = Readonly<Record<string, GitStatus | null | undefined>>;

/** The status of every folder, read again when something changes on disk. The chosen one comes from the Git store, which its actions keep fresh. */
export function useRepoStatuses(folders: readonly string[], chosen: string | null): RepoStatuses {
  const version = useAppStore((state) => state.diskVersion);
  const current = useGitStore((state) => (state.cwd === chosen ? state.status : undefined));
  const [read, setRead] = useState<RepoStatuses>({});
  const wanted = useRef({ folders, chosen });
  // One round at a time: changes that come faster than git answers must not pile up processes.
  const [readAll] = useState(() =>
    oneAtATime(async () => {
      const { folders, chosen } = wanted.current;
      const others = folders.filter((folder) => folder !== chosen || useGitStore.getState().cwd !== folder);
      await Promise.all(
        others.map(async (folder) => {
          try {
            const status = await gitStatus(folder);
            setRead((before) => ({ ...before, [folder]: status }));
          } catch {
            // One that cannot be read keeps what was last known of it.
          }
        }),
      );
    }),
  );

  useEffect(() => {
    wanted.current = { folders, chosen };
    void readAll();
  }, [folders, chosen, version, readAll]);

  return useMemo(() => (chosen !== null && current !== undefined ? { ...read, [chosen]: current } : read), [read, chosen, current]);
}

/** What is said of a repository in the list; nothing until it has been read. */
function detail(status: GitStatus | null | undefined): string | undefined {
  if (status === undefined) return undefined;
  if (status === null) return "no repository";
  const count = status.files.length;
  return `${status.branch} · ${count} ${count === 1 ? "change" : "changes"}`;
}

interface Props {
  folders: readonly string[];
  chosen: string;
  statuses: RepoStatuses;
  onChoose: (folder: string) => void;
  /** Stops showing an added folder; the folder itself is not touched. */
  onRemove: (folder: string) => void;
}

/** The repositories to choose from, and what stops showing the added ones. */
function RepoMenu({ at, folders, chosen, statuses, onChoose, onRemove, onClose }: Props & { at: { x: number; y: number }; onClose: () => void }) {
  const picking = (act: (folder: string) => void, folder: string) => (): void => {
    onClose();
    act(folder);
  };

  // Out of the row, which contains what is fixed inside it.
  return createPortal(
    <ContextMenu label="Repositories" at={at} onClose={onClose}>
      {folders.map((folder) => (
        <MenuItem key={folder} icon={folder === chosen ? Check : Folder} label={baseName(folder)} hint={detail(statuses[folder])} onPick={picking(onChoose, folder)} />
      ))}
      <hr className="my-1 border-border" />
      {/* The first is the workspace's own, which cannot leave it. */}
      {folders.slice(1).map((folder) => (
        <MenuItem key={folder} icon={X} label={`Remove ${baseName(folder)}`} onPick={picking(onRemove, folder)} />
      ))}
    </ContextMenu>,
    document.body,
  );
}

/** Which repository the view, and the Git button of the header, act on. It sits before the branch. */
export function RepoPicker(props: Props) {
  const { chosen } = props;
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);

  return (
    <>
      <button
        type="button"
        aria-label={`Repository ${baseName(chosen)}`}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        title={chosen}
        className="flex max-w-36 shrink-0 items-center gap-1 rounded-md px-1 py-0.5 font-mono text-sm hover:bg-hover"
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setAt({ x: box.left, y: box.bottom });
        }}
      >
        <Folder size={12} aria-hidden className="shrink-0" />
        <span className="truncate">{baseName(chosen)}</span>
        <ChevronDown size={12} aria-hidden className="shrink-0" />
      </button>
      {at && <RepoMenu {...props} at={at} onClose={() => setAt(null)} />}
    </>
  );
}
