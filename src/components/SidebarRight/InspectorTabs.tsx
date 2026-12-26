import { FileDiff, Files, GitPullRequest, ListTodo, type LucideIcon } from "lucide-react";
import type { InspectorView } from "../../store/useAppStore";


interface Tab {
  view: InspectorView;
  label: string;
  icon: LucideIcon;
}

export const TABS: readonly Tab[] = [
  { view: "files", label: "Files", icon: Files },
  { view: "changes", label: "Changes", icon: FileDiff },
  { view: "pr", label: "Pull request", icon: GitPullRequest },
  { view: "tasks", label: "Tasks", icon: ListTodo },
];

/**
 * In a narrow panel the tabs keep their icon, so they never scroll. The names
 * stay readable to assistive technology.
 */
const labelFit = (selected: boolean): string => (selected ? "@max-[17rem]:sr-only" : "@max-[30rem]:sr-only");

interface Props {
  active: InspectorView;
  /** How many files have changes not yet committed. */
  changed: number;
  onSelect: (view: InspectorView) => void;
}

export function InspectorTabs({ active, changed, onSelect }: Props) {
  return (
    <div role="tablist" aria-label="Inspector views" className="flex min-w-0 flex-1 gap-0.5 overflow-hidden text-sm">
      {TABS.map(({ view, label, icon: Icon }) => (
        <button
          key={label}
          type="button"
          role="tab"
          aria-selected={view === active}
          title={label}
          className={`flex shrink-0 grow items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 ${view === active ? "bg-hover text-fg" : "text-muted hover:text-fg"}`}
          onClick={() => onSelect(view)}
        >
          <Icon size={14} aria-hidden />
          <span className={labelFit(view === active)}>{label}</span>
          {view === "changes" && changed > 0 && (
            <span className="rounded-full bg-hover px-1.5 text-xs">
              {changed}
              <span className="sr-only"> changed</span>
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
