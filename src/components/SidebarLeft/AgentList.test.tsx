import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { AgentList } from "./AgentList";

const state = () => useAppStore.getState();

/** A tab whose terminal runs the PTY session `sessionId`. */
function openSession(sessionId: string): string {
  state().addTab();
  const tabId = state().activeTabId ?? "";
  state().setSession(tabId, sessionId);
  return tabId;
}

describe("AgentList", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  it("says when agents will show up, ignoring sessions that have no terminal", () => {
    state().setAgents([{ sessionId: "gone", agent: "claude", state: "idle" }]);
    render(<AgentList />);

    expect(screen.getByRole("heading", { name: "Agents" })).toBeInTheDocument();
    expect(screen.getByText("Agents show up here once they are running in a terminal.")).toBeInTheDocument();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("names each agent by workspace with its state, and goes to its terminal", async () => {
    openSession("s-home");
    state().addWorkspace("/code/api");
    const apiTab = openSession("s-api");
    state().selectWorkspace(null);
    state().setAgents([
      { sessionId: "s-home", agent: "codex", state: "idle" },
      { sessionId: "s-api", agent: "claude", state: "working" },
    ]);
    render(<AgentList />);

    expect(screen.getByRole("button", { name: /Home · codex.*idle/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /api · claude.*working/ }));

    expect(state().activeTabId).toBe(apiTab);
    expect(state().activeWorkspaceId).toBe(state().workspaces[0].id);
  });

  it("marks an agent waiting for an answer as blocked", () => {
    openSession("s1");
    state().setAgents([{ sessionId: "s1", agent: "claude", state: "blocked" }]);
    render(<AgentList />);

    expect(screen.getByRole("button", { name: /Home · claude.*blocked/ })).toBeInTheDocument();
  });

  it("lists first the agents waiting for an answer, and keeps the others in their order", () => {
    for (const session of ["s1", "s2", "s3", "s4"]) openSession(session);
    state().setAgents([
      { sessionId: "s1", agent: "claude", state: "idle" },
      { sessionId: "s2", agent: "codex", state: "blocked" },
      { sessionId: "s3", agent: "gemini", state: "working" },
      { sessionId: "s4", agent: "aider", state: "blocked" },
    ]);
    render(<AgentList />);

    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Home · codexblocked",
      "Home · aiderblocked",
      "Home · claudeidle",
      "Home · geminiworking",
    ]);
  });

  it("drops the agent of a closed terminal", () => {
    const tab = openSession("s1");
    state().setAgents([{ sessionId: "s1", agent: "claude", state: "idle" }]);
    render(<AgentList />);

    act(() => state().closeTab(tab));

    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    expect(screen.getByText(/Agents show up here/)).toBeInTheDocument();
  });
});
