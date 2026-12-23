import { useEffect, useMemo, useRef, useState } from "react";
import { oneAtATime } from "../../lib/oneAtATime";
import { baseName } from "../../lib/paths";
import { type GitStatus, gitStatus } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";
import { useGitStore } from "../../store/useGitStore";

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

function label(folder: string, status: GitStatus | null | undefined): string {
  if (status === undefined) return baseName(folder);
  if (status === null) return `${baseName(folder)} · no repository`;
  return `${baseName(folder)} · ${status.branch} · ${status.files.length}`;
}

interface Props {
  folders: readonly string[];
  chosen: string;
  statuses: RepoStatuses;
  onChoose: (folder: string) => void;
}

/** Which repository Changes, the pull request, Tasks and the Git button act on. */
export function RepoPicker({ folders, chosen, statuses, onChoose }: Props) {
  return (
    <div className="shrink-0 border-b border-border px-3 py-1.5">
      <select aria-label="Repository" title={chosen} className="w-full rounded-md border border-border bg-bg px-1 py-0.5 text-sm" value={chosen} onChange={(event) => onChoose(event.target.value)}>
        {folders.map((folder) => (
          <option key={folder} value={folder}>
            {label(folder, statuses[folder])}
          </option>
        ))}
      </select>
    </div>
  );
}
