import type { LineTotals } from "../../../lib/changes";

export function LineCounts({ added, removed }: LineTotals) {
  return (
    <span className="shrink-0 whitespace-nowrap font-mono text-xs">
      <span className="text-green-400">+{added}</span> <span className="text-red-400">-{removed}</span>
    </span>
  );
}
