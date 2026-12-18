import { PanelToggle } from "../PanelToggle";
import { AgentList } from "./AgentList";
import { Footer } from "./Footer";
import { WorkspaceList } from "./WorkspaceList";

export function SidebarLeft() {
  return (
    <section aria-label="Workspaces" className="flex h-full flex-col bg-surface">
      {/* The toggle sits on the right, clear of the macOS window buttons. */}
      <div data-tauri-drag-region className="flex h-9 shrink-0 items-center justify-end px-2">
        <PanelToggle side="left" />
      </div>
      <WorkspaceList />
      <AgentList />
      <Footer />
    </section>
  );
}
