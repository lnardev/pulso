import { Archive, FolderPlus, Settings } from "lucide-react";
import { useState } from "react";
import { useAppStore } from "../../store/useAppStore";
import { ArchivedList } from "./ArchivedList";
import { SettingsDialog } from "./SettingsDialog";
import { TodoButton } from "./TodoButton";

export function Footer() {
  const running = useAppStore((state) => state.tabs.filter((tab) => !tab.exited).length);
  const setAddingProject = useAppStore((state) => state.setAddingProject);
  const [shown, setShown] = useState<"archived" | "settings" | null>(null);
  const toggle = (window: "archived" | "settings"): void => setShown(shown === window ? null : window);
  const close = (): void => setShown(null);

  return (
    <footer className="relative flex h-10 shrink-0 items-center justify-between border-t border-border px-2 text-xs text-muted">
      <div className="flex gap-1">
        <button type="button" className="icon-button" aria-label="Add project" title="Add project" onClick={() => setAddingProject(true)}>
          <FolderPlus size={16} aria-hidden />
        </button>
        <button type="button" className="icon-button" aria-label="Archived workspaces" title="Archived workspaces" aria-expanded={shown === "archived"} onClick={() => toggle("archived")}>
          <Archive size={16} aria-hidden />
        </button>
        <TodoButton />
      </div>
      <div className="flex items-center gap-2">
        <span>{running} running</span>
        <button type="button" className="icon-button" aria-label="Settings" title="Settings" aria-expanded={shown === "settings"} onClick={() => toggle("settings")}>
          <Settings size={16} aria-hidden />
        </button>
      </div>
      {shown === "archived" && <ArchivedList onClose={close} />}
      {shown === "settings" && <SettingsDialog onClose={close} />}
    </footer>
  );
}
