import { isMacOs } from "../../lib/platform";
import { tabLabel, useAppStore } from "../../store/useAppStore";
import { PanelToggle } from "../PanelToggle";
import { GitButton } from "./GitButton";
import { IdeButton } from "./IdeButton";
import { PaneArea } from "./PaneArea";

export function TerminalPane() {
  const leftCollapsed = useAppStore((state) => state.leftCollapsed);
  const rightCollapsed = useAppStore((state) => state.rightCollapsed);

  const tabs = useAppStore((state) => state.tabs);
  const activeTabId = useAppStore((state) => state.activeTabId);
  const workspaces = useAppStore((state) => state.workspaces);
  const activeWorkspaceId = useAppStore((state) => state.activeWorkspaceId);
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const workspace = workspaces.find((entry) => entry.id === activeWorkspaceId);
  const machine = useAppStore((state) => state.machines.find((entry) => entry.id === state.activeWorkspaceId));

  return (
    <section aria-label="Terminal" className="flex h-full flex-col bg-bg">
      <header
        data-tauri-drag-region
        className={`flex h-9 shrink-0 items-center gap-2 border-b border-border px-3 ${leftCollapsed && isMacOs ? "pl-20" : ""}`}
      >
        {leftCollapsed && <PanelToggle side="left" />}
        <h1 className="truncate text-sm">{activeTab ? tabLabel(activeTab, workspaces) : "Pulso"}</h1>
        {(workspace ?? machine) && <span className="truncate text-sm text-muted">{(workspace ?? machine)?.name}</span>}
        <div className="ml-auto flex min-w-0 items-center gap-2">
          {workspace && <GitButton key={`git:${workspace.id}`} workspace={workspace} />}
          {workspace && <IdeButton key={`ide:${workspace.id}`} folder={workspace.path} />}
          {rightCollapsed && <PanelToggle side="right" />}
        </div>
      </header>
      <PaneArea />
    </section>
  );
}
