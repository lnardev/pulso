import { Diff, FileDiff, Files, GitPullRequest, type LucideIcon } from "lucide-react";

export type InspectorView = "files" | "changes" | "diff";

interface Tab {
  /** `null` for a view that does not exist yet. */
  view: InspectorView | null;
  label: string;
  icon: LucideIcon;
}

const TABS: readonly Tab[] = [
  { view: "files", label: "Files", icon: Files },
  { view: "changes", label: "Changes", icon: FileDiff },
  { view: null, label: "Pull request", icon: GitPullRequest },
  { view: "diff", label: "Diff", icon: Diff },
];

/**
 * In a narrow panel the tabs keep their icon, so they never scroll. The names
 * stay readable to assistive technology.
 */
const labelFit = (selected: boolean): string => (selected ? "@max-[17rem]:sr-only" : "@max-[26rem]:sr-only");

export function InspectorTabs({ active, onSelect }: { active: InspectorView; onSelect: (view: InspectorView) => void }) {
  return (
    <div role="tablist" aria-label="Inspector views" className="flex min-w-0 gap-0.5 overflow-hidden text-sm">
      {TABS.map(({ view, label, icon: Icon }) => (
        <button
          key={label}
          type="button"
          role="tab"
          aria-selected={view === active}
          disabled={view === null}
          title={view === null ? "Not available yet" : label}
          className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 disabled:opacity-50 ${view === active ? "bg-hover text-fg" : "text-muted enabled:hover:text-fg"}`}
          onClick={() => view && onSelect(view)}
        >
          <Icon size={14} aria-hidden />
          <span className={labelFit(view === active)}>{label}</span>
        </button>
      ))}
    </div>
  );
}
