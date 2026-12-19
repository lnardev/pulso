import { Plus, X } from "lucide-react";
import { useContextMenu } from "../../lib/useContextMenu";
import { useAppStore } from "../../store/useAppStore";
import { NameField } from "../NameField";
import { TabMenu } from "./TabMenu";
import { type BarTab, useBarTabs } from "./useBarTabs";

interface TabProps {
  tab: BarTab;
  renaming: boolean;
  onMenu: (x: number, y: number) => void;
  onNamed: (name: string | null, byKey: boolean) => void;
}

function Tab({ tab, renaming, onMenu, onNamed }: TabProps) {
  const { label, title, selected, icon, mark } = tab;

  return (
    <div
      className={`group flex h-7 w-44 min-w-24 items-center rounded-md pr-1 ${selected ? "bg-hover text-fg" : "text-muted"}`}
      // A right click must not move the focus: it returns there when the menu closes.
      onMouseDown={(event) => event.button === 2 && event.preventDefault()}
      onContextMenu={(event) => {
        // The name field keeps the system's menu, to paste into it.
        if (renaming) return;
        event.preventDefault();
        onMenu(event.clientX, event.clientY);
      }}
    >
      {renaming ? (
        <NameField initial={label} label="Tab name" onDone={onNamed} />
      ) : (
        <button type="button" role="tab" aria-selected={selected} title={title} className="flex h-full min-w-0 flex-1 items-center gap-2 pl-2 text-left text-sm" onClick={tab.select}>
          {icon}
          <span className="truncate">{label}</span>
          {mark}
        </button>
      )}
      <button type="button" aria-label={`Close ${label}`} className={`icon-button ${selected ? "" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"}`} onClick={tab.close}>
        <X size={12} aria-hidden />
      </button>
    </div>
  );
}

export function TabBar() {
  const tabs = useBarTabs();
  const addTab = useAppStore((state) => state.addTab);
  const { menu, renaming, open, close, rename, endRename } = useContextMenu();
  const chosen = tabs.findIndex((tab) => tab.key === menu?.key);

  return (
    <div role="tablist" className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-2">
      {tabs.map((tab) => (
        <Tab
          key={tab.key}
          tab={tab}
          renaming={renaming === tab.key}
          onMenu={(x, y) => open(tab.key, x, y)}
          onNamed={(name, byKey) => {
            if (name !== null) tab.rename?.(name);
            endRename(byKey);
          }}
        />
      ))}
      <button type="button" className="icon-button" aria-label="New terminal" title="New terminal" onClick={addTab}>
        <Plus size={16} aria-hidden />
      </button>
      {menu && chosen >= 0 && <TabMenu at={menu} tabs={tabs} index={chosen} onRename={() => rename(menu.key)} onClose={close} />}
    </div>
  );
}
