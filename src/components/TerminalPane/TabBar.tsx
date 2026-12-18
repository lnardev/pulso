import { Plus, SquareTerminal, X } from "lucide-react";
import { tabLabel, useAppStore } from "../../store/useAppStore";

export function TabBar() {
  const { tabs, activeTabId, activeWorkspaceId, addTab, selectTab, closeTab } = useAppStore();
  const visible = tabs.filter((tab) => tab.workspaceId === activeWorkspaceId);

  return (
    <div role="tablist" className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-2">
      {visible.map((tab) => (
        <div
          key={tab.id}
          className={`group flex h-7 w-44 min-w-24 items-center rounded-md pr-1 ${tab.id === activeTabId ? "bg-hover text-fg" : "text-muted"}`}
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab.id === activeTabId}
            title={tabLabel(tab)}
            className="flex h-full min-w-0 flex-1 items-center gap-2 pl-2 text-left text-sm"
            onClick={() => selectTab(tab.id)}
          >
            <SquareTerminal size={14} className="shrink-0" aria-hidden />
            <span className="truncate">{tabLabel(tab)}</span>
            {tab.exited && <span role="img" aria-label="Process exited" className="size-1.5 shrink-0 rounded-full bg-muted" />}
          </button>
          <button
            type="button"
            aria-label={`Close ${tabLabel(tab)}`}
            className={`icon-button ${tab.id === activeTabId ? "" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"}`}
            onClick={() => closeTab(tab.id)}
          >
            <X size={12} aria-hidden />
          </button>
        </div>
      ))}
      <button type="button" className="icon-button" aria-label="New terminal" title="New terminal" onClick={addTab}>
        <Plus size={16} aria-hidden />
      </button>
    </div>
  );
}
