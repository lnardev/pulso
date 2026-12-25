import { CircleCheck, CircleX, Clock, type LucideIcon } from "lucide-react";
import type { Checks, Review } from "../../lib/tauri";

export const PILL_COLORS = {
  green: "border-green-500/40 bg-green-500/10 text-green-300",
  red: "border-red-500/40 bg-red-500/10 text-red-300",
  amber: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  violet: "border-violet-500/40 bg-violet-500/10 text-violet-300",
  plain: "border-border text-muted",
} as const;

/** How each result of the checks looks; what it is called is up to the view. */
export const CHECK_LOOKS: Record<Checks, { Icon: LucideIcon; color: string }> = {
  passing: { Icon: CircleCheck, color: PILL_COLORS.green },
  failing: { Icon: CircleX, color: PILL_COLORS.red },
  pending: { Icon: Clock, color: PILL_COLORS.amber },
};

/** How each decision of the reviewers reads and looks, as a pill or as plain text. */
export const REVIEW_LOOKS: Record<Review, { label: string; Icon: LucideIcon; color: string; text: string }> = {
  approved: { label: "Approved", Icon: CircleCheck, color: PILL_COLORS.green, text: "text-green-400" },
  changesRequested: { label: "Changes requested", Icon: CircleX, color: PILL_COLORS.red, text: "text-red-400" },
  required: { label: "Review required", Icon: Clock, color: PILL_COLORS.plain, text: "text-muted" },
  pending: { label: "Pending review", Icon: Clock, color: PILL_COLORS.amber, text: "text-amber-400" },
};

export function Pill({ label, Icon, color }: { label: string; Icon: LucideIcon; color: string }) {
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs ${color}`}>
      <Icon size={12} aria-hidden />
      {label}
    </span>
  );
}
