import { isMacOs } from "../../lib/platform";
import { PanelToggle } from "../PanelToggle";
import { AgentList } from "./AgentList";
import { Footer } from "./Footer";
import { WorkspaceList } from "./WorkspaceList";

export function SidebarLeft() {
  return (
    <section aria-label="Workspaces" className="flex h-full flex-col bg-surface">
      <div data-tauri-drag-region className={`flex h-9 shrink-0 items-center px-2 ${isMacOs ? "pl-20" : ""}`}>
        <PanelToggle side="left" />
      </div>
      <WorkspaceList />
      <AgentList />
      <Footer />
    </section>
  );
}
