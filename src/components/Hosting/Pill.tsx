import { CircleCheck, CircleX, Clock, type LucideIcon } from "lucide-react";
import type { Checks } from "../../lib/tauri";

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

export function Pill({ label, Icon, color }: { label: string; Icon: LucideIcon; color: string }) {
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs ${color}`}>
      <Icon size={12} aria-hidden />
      {label}
    </span>
  );
}
