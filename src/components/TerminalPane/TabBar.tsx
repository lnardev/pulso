import { Columns2, Plus, X } from "lucide-react";
import { useContextMenu } from "../../lib/useContextMenu";
import { SPLIT_KEYS } from "../../lib/usePaneShortcuts";
import { FIRST_PANE, paneOf } from "../../store/arrange";
import { useAppStore } from "../../store/useAppStore";
import { NameField } from "../NameField";
import { TabMenu } from "./TabMenu";
import { PaneActions } from "./PaneActions";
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
      className={`group flex h-8 min-w-40 max-w-64 shrink-0 items-center rounded-md pr-1 ${selected ? "bg-hover text-fg" : "text-muted hover:text-fg"}`}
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
        <button type="button" role="tab" aria-selected={selected} title={title} className="flex h-full min-w-0 flex-1 items-center gap-2 pl-3.5 pr-1.5 text-left text-sm" onClick={tab.select}>
          {icon}
          <span className="truncate">{label}</span>
          {mark}
        </button>
      )}
      <button type="button" aria-label={`Close ${label}`} className="icon-button opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={tab.close}>
        <X size={12} aria-hidden />
      </button>
    </div>
  );
}

export function TabBar({ pane = FIRST_PANE, split = false }: { pane?: string; split?: boolean }) {
  const tabs = useBarTabs(pane);
  // A pane of files leaves the terminals to their own, unless there is none to go to.
  const filesOnly = useAppStore((state) => {
    const here = (item: { workspaceId: string | null }): boolean => item.workspaceId === state.activeWorkspaceId;
    return state.files.some((file) => here(file) && paneOf(file) === pane) && state.tabs.some(here);
  });
  const addTab = (): void => {
    const store = useAppStore.getState();
    store.focusPane(pane);
    store.addTab();
  };
  const splitRight = (): void => {
    const store = useAppStore.getState();
    store.focusPane(pane);
    store.splitPane("right");
  };
  const { menu, renaming, open, close, rename, endRename } = useContextMenu();
  const chosen = tabs.findIndex((tab) => tab.key === menu?.key);

  return (
    <div
      className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2"
      // A press on the bar leaves the keyboard in the terminal; the name field needs its own.
      onMouseDown={(event) => event.target instanceof HTMLInputElement || event.preventDefault()}
    >
      <div role="tablist" className="flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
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
        {!filesOnly && (
          <>
            <button type="button" className="icon-button" aria-label="New terminal" title="New terminal" onClick={addTab}>
              <Plus size={16} aria-hidden />
            </button>
            <button type="button" className="icon-button" aria-label="Split terminal" title={`Split terminal (${SPLIT_KEYS.right})`} onClick={splitRight}>
              <Columns2 size={14} aria-hidden />
            </button>
          </>
        )}
      </div>
      <PaneActions pane={pane} split={split} />
      {menu && chosen >= 0 && <TabMenu at={menu} tabs={tabs} index={chosen} onRename={() => rename(menu.key)} onClose={close} />}
    </div>
  );
}
