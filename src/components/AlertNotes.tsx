import { useEffect } from "react";
import { type AgentAlert, useAppStore } from "../store/useAppStore";

const SHOWN_MS = 8000;

function Note({ alert }: { alert: AgentAlert }) {
  const dismiss = useAppStore((state) => state.dismissAlert);
  const selectTab = useAppStore((state) => state.selectTab);

  useEffect(() => {
    const timer = window.setTimeout(() => dismiss(alert.id), SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [alert.id, dismiss]);

  return (
    <button
      type="button"
      className="max-w-xs truncate rounded-lg border border-border bg-surface px-3 py-2 text-left text-sm text-fg shadow-lg hover:bg-hover"
      onClick={() => {
        selectTab(alert.tabId);
        dismiss(alert.id);
      }}
    >
      {alert.text}
    </button>
  );
}

/** What the agents have to say, in the corner of the window. */
export function AlertNotes() {
  const alerts = useAppStore((state) => state.alerts);
  const tabs = useAppStore((state) => state.tabs);
  // The list of projects says it, so only a minimized list leaves it to be said here.
  const notice = useAppStore((state) => (state.leftCollapsed ? state.notice : null));
  // A closed terminal has nowhere to take you.
  const open = alerts.filter((alert) => tabs.some((tab) => tab.id === alert.tabId));

  return (
    <div role="status" className="fixed bottom-3 right-3 z-40 flex flex-col items-end gap-2">
      {notice && (
        <div role="alert">
          <button type="button" title="Dismiss" className="max-w-xs break-words rounded-lg border border-border bg-surface px-3 py-2 text-left text-sm text-red-400 shadow-lg hover:bg-hover" onClick={() => useAppStore.getState().setNotice(null)}>
            {notice}
          </button>
        </div>
      )}
      {open.map((alert) => (
        <Note key={alert.id} alert={alert} />
      ))}
    </div>
  );
}
