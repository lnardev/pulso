import { useAppStore } from "../../store/useAppStore";
import { PanelToggle } from "../PanelToggle";
import { TABS } from "./InspectorTabs";
import { useInspectorData } from "./useInspectorData";

/** The right panel while minimized: each view stays one click away. */
export function InspectorRail() {
  const { changed } = useInspectorData();

  return (
    <section aria-label="Minimized inspector" className="flex h-full flex-col items-center gap-1 bg-bg pb-2">
      <div data-tauri-drag-region className="flex h-9 w-full shrink-0 items-center justify-center border-b border-border">
        <PanelToggle side="right" />
      </div>
      {TABS.map(({ view, label, icon: Icon }) => {
        const count = view === "changes" ? changed : 0;
        return (
          <button
            key={view}
            type="button"
            className="icon-button relative"
            aria-label={count > 0 ? `${label}, ${count} changed` : label}
            title={label}
            onClick={() => useAppStore.getState().openInspector(view)}
          >
            <Icon size={18} aria-hidden />
            {count > 0 && <span className="absolute -right-2.5 -top-1.5 rounded-full bg-hover px-1 text-[10px] leading-4 text-fg">{count}</span>}
          </button>
        );
      })}
    </section>
  );
}
