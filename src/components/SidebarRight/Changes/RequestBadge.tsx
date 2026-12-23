import { GitPullRequest } from "lucide-react";
import { useEffect } from "react";
import { requestKey, useBranchRequest } from "../../../store/useBranchRequest";
import { CHECK_LOOKS } from "../../Hosting/Pill";
import { CHECKS, MARK, NOUN } from "../PullRequest/words";

const ENDED = { merged: "Merged", closed: "Closed" } as const;

/** The request of the branch, if it has one: its number and how it goes. It opens the whole of it. */
export function RequestBadge({ root, branch, onOpen }: { root: string; branch: string; onOpen: () => void }) {
  const view = useBranchRequest((state) => state.reads[requestKey(root, branch)]?.view);

  useEffect(() => {
    useBranchRequest.getState().load(root, branch);
  }, [root, branch]);

  if (!view?.request) return null;
  const { number, state, checks } = view.request;
  const noun = NOUN[view.provider];
  const ended = state === "open" ? null : ENDED[state];
  const look = !ended && checks ? CHECK_LOOKS[checks] : null;
  const label = [`${noun.charAt(0).toUpperCase()}${noun.slice(1)} ${MARK[view.provider]}${number}`, ended ?? (checks && CHECKS[checks])].filter(Boolean).join(", ");

  return (
    <button type="button" className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-border px-1.5 py-0.5 text-xs hover:bg-hover" aria-label={label} title={label} onClick={onOpen}>
      <GitPullRequest size={12} aria-hidden />
      {`${MARK[view.provider]}${number}`}
      {ended && <span className="text-muted">{ended}</span>}
      {look && <look.Icon size={12} aria-hidden className={look.color.split(" ").at(-1)} />}
    </button>
  );
}
