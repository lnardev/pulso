import { baseName } from "../../lib/paths";
import { isMacOs } from "../../lib/platform";
import { terminalInView } from "../../store/arrange";
import { activeRoot, tabLabel, useAppStore } from "../../store/useAppStore";
import { PanelToggle } from "../PanelToggle";
import { GitButton } from "./GitButton";
import { IdeButton } from "./IdeButton";
import { PaneArea } from "./PaneArea";

export function TerminalPane() {
  const leftCollapsed = useAppStore((state) => state.leftCollapsed);
  const rightCollapsed = useAppStore((state) => state.rightCollapsed);

  const tabs = useAppStore((state) => state.tabs);
  const shownTabId = useAppStore(terminalInView);
  const workspaces = useAppStore((state) => state.workspaces);
  const activeWorkspaceId = useAppStore((state) => state.activeWorkspaceId);
  const shownTab = tabs.find((tab) => tab.id === shownTabId);
  const workspace = workspaces.find((entry) => entry.id === activeWorkspaceId);
  const repo = useAppStore((state) => (workspace ? activeRoot(workspace, state.repos) : null));
  const machine = useAppStore((state) => state.machines.find((entry) => entry.id === state.activeWorkspaceId));

  return (
    <section aria-label="Terminal" className="flex h-full flex-col bg-bg">
      <header
        data-tauri-drag-region
        className={`@container relative z-20 flex h-9 shrink-0 items-center gap-2 border-b border-border px-3 ${leftCollapsed && isMacOs ? "pl-20" : ""}`}
      >
        {leftCollapsed && <PanelToggle side="left" />}
        <h1 className="truncate text-sm">{shownTab ? tabLabel(shownTab) : "Pulso"}</h1>
        {(workspace ?? machine) && <span className="truncate text-sm text-muted">{(workspace ?? machine)?.name}</span>}
        <div className="ml-auto flex min-w-0 items-center gap-2">
          {/* A window left open for one repository must not carry over to another. */}
          {workspace && repo && <GitButton key={`git:${workspace.id}:${repo}`} workspace={{ ...workspace, path: repo }} repository={workspace.folders?.length ? baseName(repo) : undefined} />}
          {workspace && <IdeButton key={`ide:${workspace.id}`} folder={workspace.path} />}
          {rightCollapsed && <PanelToggle side="right" />}
        </div>
      </header>
      <PaneArea />
    </section>
  );
}
