import { Check, CircleAlert, CircleDashed } from "lucide-react";
import type { AgentState } from "../../lib/tauri";
import { type TerminalTab, useAppStore } from "../../store/useAppStore";

const LOOK: Record<AgentState, { icon: typeof Check; color: string }> = {
  working: { icon: CircleDashed, color: "text-amber-400" },
  idle: { icon: Check, color: "text-muted" },
  blocked: { icon: CircleAlert, color: "text-red-400" },
};

export function AgentList() {
  const agents = useAppStore((state) => state.agents);
  const tabs = useAppStore((state) => state.tabs);
  const workspaces = useAppStore((state) => state.workspaces);
  const selectTab = useAppStore((state) => state.selectTab);
  const listed = agents.flatMap((agent) => {
    const tab = tabs.find((candidate) => candidate.sessionId === agent.sessionId);
    return tab ? [{ ...agent, tab }] : [];
  });
  // Whoever waits for an answer comes first; the sort leaves the rest as they were.
  listed.sort((one, other) => Number(other.state === "blocked") - Number(one.state === "blocked"));
  const workspaceName = (tab: TerminalTab): string => workspaces.find((entry) => entry.id === tab.workspaceId)?.name ?? "Home";

  return (
    <div className="min-h-0 flex-1 overflow-y-auto border-t border-border px-2 py-1">
      <h2 className="px-1 py-1 text-xs text-muted">Agents</h2>
      {listed.length === 0 && <p className="px-1 py-1 text-sm text-muted">Agents show up here once they are running in a terminal.</p>}
      <ul>
        {listed.map(({ agent, state, tab }) => {
          const { icon: Icon, color } = LOOK[state];
          return (
            <li key={tab.id}>
              <button type="button" className="flex w-full items-start gap-2 rounded-md px-1 py-1 text-left hover:bg-hover" onClick={() => selectTab(tab.id)}>
                <Icon size={14} aria-hidden className={`mt-0.5 shrink-0 ${color}`} />
                <span className="min-w-0 font-mono text-xs">
                  <span className="block truncate text-fg">
                    {workspaceName(tab)} · {agent}
                  </span>
                  <span className={`block ${color}`}>{state}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
