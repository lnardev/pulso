import { useEffect, useState } from "react";
import { type ListedRequest, type PrList, prList, prOpenPage, type Review } from "../../../lib/tauri";
import { CHECK_COLORS, CHECKS, NOUN } from "./words";

const REVIEWS: Record<Review, string> = { approved: "Approved", changesRequested: "Changes requested", required: "Review required" };
const REVIEW_COLORS: Record<Review, string> = { approved: "text-green-400", changesRequested: "text-red-400", required: "text-muted" };

interface Read {
  key: string;
  list: PrList | null;
  error: string | null;
}

/** The open requests of the repository; `null` while they are being read. */
function useOpenRequests(root: string, version: number): Read | null {
  const key = `${root}\n${version}`;
  const [read, setRead] = useState<Read | null>(null);

  useEffect(() => {
    let current = true;
    prList(root)
      .then((list) => current && setRead({ key, list, error: null }))
      .catch((failure: unknown) => current && setRead({ key, list: null, error: String(failure) }));
    return () => {
      current = false;
    };
  }, [root, key]);

  return read?.key === key ? read : null;
}

function Row({ root, request }: { root: string; request: ListedRequest }) {
  const { number, title, branch, draft, checks, conflicts, review } = request;
  return (
    <li>
      <button type="button" className="flex w-full flex-col gap-0.5 px-3 py-1.5 text-left hover:bg-hover" onClick={() => void prOpenPage(root, number)}>
        <span className="break-words text-sm">
          <span className="text-muted">#{number}</span> {title}
        </span>
        <span className="flex w-full flex-wrap items-center gap-x-2 text-xs text-muted">
          <span className="truncate">{branch}</span>
          {draft && <span>Draft</span>}
          {checks && <span className={CHECK_COLORS[checks]}>{CHECKS[checks]}</span>}
          {conflicts && <span className="text-red-400">Conflicts</span>}
          {review && <span className={REVIEW_COLORS[review]}>{REVIEWS[review]}</span>}
        </span>
      </button>
    </li>
  );
}

interface Props {
  root: string;
  version: number;
  /** A failure already on screen, which is not said a second time. */
  said?: string | null;
}

/** Every open request of the repository, read again when `version` changes. */
export function OpenRequests({ root, version, said }: Props) {
  const read = useOpenRequests(root, version);
  const noun = NOUN[read?.list?.provider ?? "github"];
  const requests = read?.list?.requests ?? [];

  if (read && read.error !== null && read.error === said) return null;

  return (
    <section className="border-t border-border py-2">
      <h3 className="px-3 pb-1 text-xs font-medium text-muted">Open {noun}s</h3>
      {!read && <p className="px-3 text-xs text-muted">Loading…</p>}
      {read && read.error !== null && (
        <p role="alert" className="select-text break-words px-3 text-xs text-red-400">
          {read.error}
        </p>
      )}
      {read?.list && requests.length === 0 && <p className="px-3 text-xs text-muted">No open {noun}s</p>}
      <ul>
        {requests.map((request) => (
          <Row key={request.number} root={root} request={request} />
        ))}
      </ul>
      {read?.list?.more && <p className="px-3 pt-1 text-xs text-muted">Only the first {requests.length} are shown</p>}
    </section>
  );
}
