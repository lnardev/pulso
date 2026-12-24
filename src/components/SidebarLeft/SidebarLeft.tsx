import { useAppStore } from "../../store/useAppStore";
import { PanelToggle } from "../PanelToggle";
import { AddProjectDialog } from "./AddProject/AddProjectDialog";
import { AgentList } from "./AgentList";
import { Footer } from "./Footer";
import { PullRequestList } from "./PullRequestList";
import { UpdateCard } from "./UpdateCard";
import { WorkspaceList } from "./WorkspaceList";

export function SidebarLeft() {
  const adding = useAppStore((state) => state.addingProject);
  return (
    <section aria-label="Workspaces" className="flex h-full flex-col bg-bg">
      {/* The toggle sits on the right, clear of the macOS window buttons. */}
      <div data-tauri-drag-region className="flex h-9 shrink-0 items-center justify-end px-2">
        <PanelToggle side="left" />
      </div>
      <WorkspaceList />
      <PullRequestList />
      <AgentList />
      {/* Stays at the bottom with every section folded. */}
      <div className="mt-auto shrink-0">
        <UpdateCard />
        <Footer />
      </div>
      {adding && <AddProjectDialog onClose={() => useAppStore.getState().setAddingProject(false)} />}
    </section>
  );
}
