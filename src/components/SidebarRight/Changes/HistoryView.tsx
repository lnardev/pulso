import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { CHANGE_MARKS, since } from "../../../lib/changes";
import { type Commit, type CommitFile, gitCommitFiles, gitLog } from "../../../lib/tauri";
import { LineCounts } from "./LineCounts";

const LIMIT = 100;

const Failure = ({ message }: { message: string }) => (
  <p role="alert" className="break-words px-4 py-2 text-sm text-red-400">
    {message}
  </p>
);

/** The files a commit changed. They are read when it is opened. */
function CommitFiles({ root, hash, onOpen }: { root: string; hash: string; onOpen: (hash: string, path: string) => void }) {
  const [files, setFiles] = useState<CommitFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    gitCommitFiles(root, hash)
      .then((found) => current && setFiles(found))
      .catch((failure: unknown) => current && setError(String(failure)));
    return () => {
      current = false;
    };
  }, [root, hash]);

  if (error) return <Failure message={error} />;
  if (!files) return <p className="px-4 py-1 text-sm text-muted">Loading files…</p>;
  return (
    <ul>
      {files.map((file) => (
        <li key={file.path}>
          <button type="button" className="flex w-full items-center gap-2.5 py-1.5 pl-8 pr-4 text-left text-sm hover:bg-hover" title={file.path} onClick={() => onOpen(hash, file.path)}>
            <span title={file.kind} className="w-4 shrink-0 font-mono text-xs text-muted">
              {CHANGE_MARKS[file.kind]}
            </span>
            <span className="truncate">{file.oldPath ? `${file.oldPath} → ${file.path.split("/").at(-1)}` : file.path}</span>
            {file.stat.added !== null && (
              <span className="ml-auto pl-2">
                <LineCounts added={file.stat.added} removed={file.stat.removed ?? 0} />
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The commits of the current branch, newest first. Open one to see its files. */
export function HistoryView({ root, onOpen }: { root: string; onOpen: (hash: string, path: string) => void }) {
  const [commits, setCommits] = useState<Commit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setCommits(null);
    setError(null);
    gitLog(root, LIMIT)
      .then((found) => current && setCommits(found))
      .catch((failure: unknown) => current && setError(String(failure)));
    return () => {
      current = false;
    };
  }, [root]);

  if (error) return <Failure message={error} />;
  if (!commits) return <p className="px-4 py-2 text-sm text-muted">Loading history…</p>;
  if (commits.length === 0) return <p className="px-4 py-2 text-sm text-muted">No commits yet</p>;
  return (
    <ul className="min-h-0 flex-1 overflow-auto pb-2">
      {commits.map((commit) => {
        const open = opened === commit.hash;
        return (
          <li key={commit.hash}>
            <button type="button" className="flex w-full items-start gap-2 px-4 py-2 text-left hover:bg-hover" aria-expanded={open} onClick={() => setOpened(open ? null : commit.hash)}>
              {open ? <ChevronDown size={14} className="mt-1 shrink-0" aria-hidden /> : <ChevronRight size={14} className="mt-1 shrink-0" aria-hidden />}
              <span className="min-w-0">
                <span className="block truncate text-base">{commit.subject}</span>
                <span className="block truncate text-xs text-muted">
                  {commit.author} · {since(commit.date)}
                </span>
              </span>
            </button>
            {open && <CommitFiles root={root} hash={commit.hash} onOpen={onOpen} />}
          </li>
        );
      })}
    </ul>
  );
}
