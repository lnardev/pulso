import { isOnScreen } from "../store/arrange";
import { useAppStore } from "../store/useAppStore";
import { type Chime, playSound } from "./sounds";
import type { Agent } from "./tauri";

/** An agent pauses while working, so only a longer quiet means it finished. */
const SETTLE_MS = 3000;

function announce(agent: Agent, chime: Chime): void {
  const state = useAppStore.getState();
  const { tabs, workspaces, preferences, pushAlert } = state;
  const tab = tabs.find((candidate) => candidate.sessionId === agent.sessionId);
  if (!tab) return;
  // Finishing in front of you needs no word; waiting for you does.
  if (chime === "done" && isOnScreen(state, tab.id) && document.hasFocus()) return;
  const workspace = workspaces.find((entry) => entry.id === tab.workspaceId)?.name ?? "Home";
  pushAlert(tab.id, `${workspace} · ${agent.agent} ${chime === "needs" ? "needs you" : "finished"}`);
  if (preferences.playSounds) playSound(chime);
}

/** Watches the agents and tells when one needs you or has finished. */
export function startAgentAlerts(): () => void {
  const finishing = new Map<string, number>();

  const cancel = (sessionId: string): void => {
    window.clearTimeout(finishing.get(sessionId));
    finishing.delete(sessionId);
  };
  const finish = (agent: Agent): void => {
    cancel(agent.sessionId);
    finishing.set(agent.sessionId, window.setTimeout(() => announce(agent, "done"), SETTLE_MS));
  };
  const follow = (agent: Agent, before: Agent | undefined): void => {
    if (agent.state === "idle") {
      if (before?.state === "working") finish(agent);
      return;
    }
    cancel(agent.sessionId);
    if (agent.state === "blocked" && before?.state !== "blocked") announce(agent, "needs");
  };

  const unsubscribe = useAppStore.subscribe((state, previous) => {
    if (state.agents === previous.agents) return;
    const before = new Map(previous.agents.map((agent) => [agent.sessionId, agent]));
    for (const agent of state.agents) {
      follow(agent, before.get(agent.sessionId));
      before.delete(agent.sessionId);
    }
    // What is left is no longer running; leaving while working is finishing.
    for (const gone of before.values()) if (gone.state === "working") finish(gone);
  });

  return () => {
    unsubscribe();
    [...finishing.keys()].forEach(cancel);
  };
}
