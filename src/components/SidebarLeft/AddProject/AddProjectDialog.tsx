import { Folder, FolderGit2, FolderPlus, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useEscape } from "../../../lib/useEscape";
import { useAppStore } from "../../../store/useAppStore";
import { CloneTab } from "./CloneTab";
import { ExistingTab } from "./ExistingTab";
import { NewFolderTab } from "./NewFolderTab";
import { type Opener, useOpen } from "./parts";

/** In the order of their number shortcuts. */
const TABS = [
  { id: "existing", label: "Existing", icon: Folder },
  { id: "clone", label: "Clone", icon: FolderGit2 },
  { id: "new", label: "New folder", icon: FolderPlus },
] as const;

type TabId = (typeof TABS)[number]["id"];

const parentOf = (path: string): string => path.slice(0, path.lastIndexOf("/")) || "/";

/** ⌘1–3, or Ctrl, choose a tab. */
function useTabShortcuts(onTab: (tab: TabId) => void): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const tab = (event.metaKey || event.ctrlKey) && TABS[Number(event.key) - 1];
      if (!tab) return;
      event.preventDefault();
      onTab(tab.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onTab]);
}

function TabList({ active, onSelect }: { active: TabId; onSelect: (tab: TabId) => void }) {
  return (
    <div role="tablist" aria-label="Project source" className="mx-6 my-5 flex shrink-0 gap-1 rounded-full bg-surface p-0.5">
      {TABS.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={id === active}
          className={`flex flex-1 items-center justify-center gap-2 rounded-full py-1 text-sm ${id === active ? "bg-hover text-fg" : "text-muted hover:text-fg"}`}
          onClick={() => onSelect(id)}
        >
          <Icon size={14} aria-hidden />
          {label}
        </button>
      ))}
    </div>
  );
}

function TabBody({ tab, opener }: { tab: TabId; opener: Opener }) {
  const workspaces = useAppStore((state) => state.workspaces);
  const roots = useMemo(() => [...new Set(workspaces.map((workspace) => parentOf(workspace.path)))], [workspaces]);
  const last = workspaces.at(-1);
  const defaultParent = last ? parentOf(last.path) : "~";

  if (tab === "existing") return <ExistingTab roots={roots} opener={opener} />;
  if (tab === "clone") return <CloneTab defaultParent={defaultParent} opener={opener} />;
  return <NewFolderTab defaultParent={defaultParent} opener={opener} />;
}

function DialogHeader({ onClose }: { onClose: () => void }) {
  return (
    <div className="flex shrink-0 items-center justify-between border-b border-border px-6 py-4">
      <h2 className="text-sm font-medium">Add project</h2>
      <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
        <X size={16} aria-hidden />
      </button>
    </div>
  );
}

export function AddProjectDialog({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<TabId>("existing");
  // Held here, so a clone under way is not forgotten by changing tabs.
  const opener = useOpen(onClose);
  const { dismiss } = opener;
  const selectTab = useCallback(
    (next: TabId) => {
      dismiss();
      setTab(next);
    },
    [dismiss],
  );
  useEscape(onClose);
  useTabShortcuts(selectTab);

  // In the body, so it is centred on the window and not on the panel that opened it.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Add project" className="flex h-[35rem] max-h-full w-[32rem] max-w-full flex-col rounded-2xl border border-border bg-bg shadow-2xl">
        <DialogHeader onClose={onClose} />
        <TabList active={tab} onSelect={selectTab} />
        <TabBody tab={tab} opener={opener} />
      </div>
    </div>,
    document.body,
  );
}
