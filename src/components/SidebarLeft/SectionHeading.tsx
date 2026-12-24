import { ChevronDown, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import type { Section } from "../../lib/preferences";
import { useAppStore } from "../../store/useAppStore";

/** Whether a part of the sidebar is folded away, and what folds or unfolds it. */
export function useFolded(section: Section): [boolean, () => void] {
  const folded = useAppStore((state) => state.preferences.foldedSections.includes(section));
  const toggle = (): void => {
    const { preferences, setPreferences } = useAppStore.getState();
    const others = preferences.foldedSections.filter((entry) => entry !== section);
    setPreferences({ foldedSections: folded ? others : [...others, section] });
  };
  return [folded, toggle];
}

/** The title of a part of the sidebar, with how much it holds; a click folds it. `children` go at its end. */
export function SectionHeading({ section, title, count, children }: { section: Section; title: string; count: number; children?: ReactNode }) {
  const [folded, toggle] = useFolded(section);
  const Chevron = folded ? ChevronRight : ChevronDown;

  return (
    <div className="flex h-8 shrink-0 items-center justify-between gap-1">
      <h2 className="min-w-0 flex-1">
        <button type="button" aria-expanded={!folded} className="flex w-full items-center gap-1 py-1 text-left text-[11px] font-semibold uppercase tracking-wide text-muted hover:text-fg" onClick={toggle}>
          <Chevron size={12} aria-hidden className="shrink-0" />
          <span className="truncate">{title}</span>
          <span aria-hidden className="ml-1 rounded-full bg-hover px-1.5 text-[10px] font-normal">
            {count}
          </span>
        </button>
      </h2>
      {children}
    </div>
  );
}
