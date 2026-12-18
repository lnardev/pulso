import { Archive, Plus } from "lucide-react";
import { confirmArchive, pickDirectory } from "../../lib/tauri";
import { tabLabel, type TerminalTab, useAppStore } from "../../store/useAppStore";
import { ArchivedList } from "./ArchivedList";

async function addFolder(): Promise<void> {
  try {
    const path = await pickDirectory();
    if (!path) return;
    useAppStore.getState().addWorkspace(path);
    if (useAppStore.getState().activeTabId === null) useAppStore.getState().addTab();
  } catch (error) {
    useAppStore.getState().setNotice(`Could not open the folder dialog. ${String(error)}`);
  }
}

async function archive(id: string, name: string): Promise<void> {
  const running = useAppStore.getState().tabs.some((tab) => tab.workspaceId === id && !tab.exited);
  try {
    if (running && !(await confirmArchive(name))) return;
    useAppStore.getState().archiveWorkspace(id);
  } catch (error) {
    useAppStore.getState().setNotice(`Could not archive ${name}. ${String(error)}`);
  }
}

function SessionRow({ tab }: { tab: TerminalTab }) {
  const active = useAppStore((state) => state.activeTabId === tab.id);
  const selectTab = useAppStore((state) => state.selectTab);
  const dot = tab.exited ? "border border-muted" : "bg-emerald-400";

  return (
    <li>
      <button
        type="button"
        aria-current={active}
        title={tabLabel(tab)}
        className={`flex h-7 w-full items-center gap-2 rounded-md pl-6 pr-2 text-left text-sm ${active ? "bg-hover text-fg" : "text-muted hover:bg-hover"}`}
        onClick={() => selectTab(tab.id)}
      >
        <span role="img" aria-label={tab.exited ? "Process exited" : "Running"} className={`size-1.5 shrink-0 rounded-full ${dot}`} />
        <span className="truncate">{tabLabel(tab)}</span>
      </button>
    </li>
  );
}

function WorkspaceGroup({ id, name, path }: { id: string | null; name: string; path?: string }) {
  const tabs = useAppStore((state) => state.tabs);
  const active = useAppStore((state) => state.activeWorkspaceId === id);
  const selectWorkspace = useAppStore((state) => state.selectWorkspace);

  return (
    <div role="group" aria-label={name} className="mb-1">
      <div className="group flex items-center rounded-md hover:bg-hover">
        <button
          type="button"
          title={path ?? name}
          className={`flex h-8 min-w-0 flex-1 items-center gap-2 px-1 text-left text-sm ${active ? "text-fg" : "text-muted"}`}
          onClick={() => selectWorkspace(id)}
        >
          <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded bg-accent/20 text-xs uppercase text-accent">
            {name.charAt(0)}
          </span>
          <span className="truncate">{name}</span>
        </button>
        {id !== null && (
          <button
            type="button"
            className="icon-button opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            aria-label={`Archive ${name}`}
            title="Archive workspace"
            onClick={() => void archive(id, name)}
          >
            <Archive size={14} aria-hidden />
          </button>
        )}
      </div>
      <ul>
        {tabs
          .filter((tab) => tab.workspaceId === id)
          .map((tab) => (
            <SessionRow key={tab.id} tab={tab} />
          ))}
      </ul>
    </div>
  );
}

export function WorkspaceList() {
  const workspaces = useAppStore((state) => state.workspaces);
  const tabs = useAppStore((state) => state.tabs);
  const notice = useAppStore((state) => state.notice);
  const visible = workspaces.filter((workspace) => !workspace.archived);
  const showHome = visible.length === 0 || tabs.some((tab) => tab.workspaceId === null);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2">
      <div className="flex items-center justify-between py-1 pl-1">
        <h2 className="text-xs text-muted">Workspaces</h2>
        <button type="button" className="icon-button" aria-label="Add workspace" title="Add workspace" onClick={() => void addFolder()}>
          <Plus size={14} aria-hidden />
        </button>
      </div>
      {notice && (
        <p role="alert" className="select-text px-1 pb-2 text-xs text-red-400">
          {notice}
        </p>
      )}
      {visible.map((workspace) => (
        <WorkspaceGroup key={workspace.id} id={workspace.id} name={workspace.name} path={workspace.path} />
      ))}
      {showHome && <WorkspaceGroup id={null} name="Home" />}
      <ArchivedList />
    </div>
  );
}
