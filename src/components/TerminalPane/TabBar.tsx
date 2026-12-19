import { Plus, SquareTerminal, X } from "lucide-react";
import type { ReactNode } from "react";
import { fileIcon } from "../../lib/fileIcons";
import { type FileTab, type TerminalTab, tabLabel, useAppStore } from "../../store/useAppStore";

interface TabProps {
  label: string;
  title: string;
  selected: boolean;
  icon: ReactNode;
  onSelect: () => void;
  onClose: () => void;
  /** Shown after the name. */
  mark?: ReactNode;
}

function Tab({ label, title, selected, icon, onSelect, onClose, mark }: TabProps) {
  return (
    <div className={`group flex h-7 w-44 min-w-24 items-center rounded-md pr-1 ${selected ? "bg-hover text-fg" : "text-muted"}`}>
      <button
        type="button"
        role="tab"
        aria-selected={selected}
        title={title}
        className="flex h-full min-w-0 flex-1 items-center gap-2 pl-2 text-left text-sm"
        onClick={onSelect}
      >
        {icon}
        <span className="truncate">{label}</span>
        {mark}
      </button>
      <button
        type="button"
        aria-label={`Close ${label}`}
        className={`icon-button ${selected ? "" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"}`}
        onClick={onClose}
      >
        <X size={12} aria-hidden />
      </button>
    </div>
  );
}

function TerminalEntry({ tab }: { tab: TerminalTab }) {
  const selected = useAppStore((state) => state.shownFile === null && state.activeTabId === tab.id);
  const selectTab = useAppStore((state) => state.selectTab);
  const closeTab = useAppStore((state) => state.closeTab);

  return (
    <Tab
      label={tabLabel(tab)}
      title={tabLabel(tab)}
      selected={selected}
      icon={<SquareTerminal size={14} className="shrink-0" aria-hidden />}
      onSelect={() => selectTab(tab.id)}
      onClose={() => closeTab(tab.id)}
      mark={tab.exited && <span role="img" aria-label="Process exited" className="size-1.5 shrink-0 rounded-full bg-muted" />}
    />
  );
}

function FileEntry({ file }: { file: FileTab }) {
  const selected = useAppStore((state) => state.shownFile === file.path);
  const openFile = useAppStore((state) => state.openFile);
  const closeFile = useAppStore((state) => state.closeFile);
  const name = file.path.slice(file.path.lastIndexOf("/") + 1);
  const { Icon, color } = fileIcon(name);

  return (
    <Tab
      label={name}
      title={file.path}
      selected={selected}
      icon={<Icon size={14} className={`shrink-0 ${color}`} aria-hidden />}
      onSelect={() => openFile(file.path)}
      onClose={() => closeFile(file.path)}
    />
  );
}

/** The terminals of the current workspace, then its open files. */
export function TabBar() {
  const { tabs, files, activeWorkspaceId, addTab } = useAppStore();

  return (
    <div role="tablist" className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-2">
      {tabs
        .filter((tab) => tab.workspaceId === activeWorkspaceId)
        .map((tab) => (
          <TerminalEntry key={tab.id} tab={tab} />
        ))}
      {files
        .filter((file) => file.workspaceId === activeWorkspaceId)
        .map((file) => (
          <FileEntry key={file.path} file={file} />
        ))}
      <button type="button" className="icon-button" aria-label="New terminal" title="New terminal" onClick={addTab}>
        <Plus size={16} aria-hidden />
      </button>
    </div>
  );
}
