import { CircleCheck, CircleX, Clock, type LucideIcon, MessageSquare } from "lucide-react";
import { useEffect, useState } from "react";
import { prReviews, type Review, type Reviews, type Verdict } from "../../../lib/tauri";
import { requestKey, useBranchRequest } from "../../../store/useBranchRequest";
import { Pill, REVIEW_LOOKS } from "../../Hosting/Pill";

const VERDICTS: Record<Verdict, { label: string; Icon: LucideIcon; color: string }> = {
  approved: { label: "Approved", Icon: CircleCheck, color: "text-green-400" },
  changesRequested: { label: "Changes requested", Icon: CircleX, color: "text-red-400" },
  commented: { label: "Commented", Icon: MessageSquare, color: "text-muted" },
  pending: { label: "Pending", Icon: Clock, color: "text-muted" },
};

interface Answer {
  number: number;
  reviews: Reviews | null;
  error: string | null;
}

/** Asked each time the request is, and only while it is on show. */
function useReviews(root: string, branch: string, number: number): Answer | null {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const turn = useBranchRequest((state) => state.asked[requestKey(root, branch)]);

  useEffect(() => {
    let current = true;
    const ask = (): void => {
      prReviews(root, number).then(
        (reviews) => current && setAnswer({ number, reviews, error: null }),
        (failure: unknown) => current && setAnswer({ number, reviews: null, error: String(failure) }),
      );
    };
    // On opening, the request is asked for right after this; waiting a turn asks once.
    const timer = setTimeout(ask, 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [root, number, turn]);

  return answer?.number === number ? answer : null;
}

function ReviewerRow({ name, verdict }: { name: string; verdict: Verdict }) {
  const { label, Icon, color } = VERDICTS[verdict];
  return (
    <li className="flex items-center justify-between gap-2">
      <span className="min-w-0 truncate" title={name}>
        {name}
      </span>
      <span className={`flex shrink-0 items-center gap-1 ${color}`}>
        <Icon size={12} aria-hidden />
        {label}
      </span>
    </li>
  );
}

/** The service's decision, or else what the verdicts add up to: it decides only where review is required. */
function outcomeOf({ decision, reviewers }: Reviews): Review | null {
  if (decision) return decision;
  if (reviewers.some(({ verdict }) => verdict === "changesRequested")) return "changesRequested";
  if (reviewers.some(({ verdict }) => verdict === "approved")) return "approved";
  return reviewers.length > 0 ? "pending" : null;
}

interface Props {
  root: string;
  branch: string;
  number: number;
  /** Whether it still waits to be merged, and so can wait for a review. */
  open: boolean;
}

export function ReviewList({ root, branch, number, open }: Props) {
  const answer = useReviews(root, branch, number);
  if (answer?.error) {
    return (
      <p role="alert" className="select-text break-words text-xs text-red-400">
        Could not read the reviews. {answer.error}
      </p>
    );
  }
  if (!answer?.reviews) return null;
  const { reviewers } = answer.reviews;
  const summed = outcomeOf(answer.reviews);
  // A closed request waits for nobody.
  const outcome = !open && summed === "pending" ? null : summed;
  if (!outcome && reviewers.length === 0) return null;
  return (
    <div className="flex flex-col items-start gap-1.5">
      {outcome && <Pill {...REVIEW_LOOKS[outcome]} />}
      {reviewers.length > 0 && (
        <ul aria-label="Reviewers" className="flex w-full flex-col gap-1 text-xs">
          {reviewers.map(({ name, verdict }) => (
            <ReviewerRow key={name} name={name} verdict={verdict} />
          ))}
        </ul>
      )}
    </div>
  );
}
