import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { restoreSessions } from "../../lib/remoteSessions";
import { useAppStore } from "../../store/useAppStore";
import { fit, ipc, resetTerminalMocks } from "../../test/terminalMocks";
import { WorkspaceList } from "../SidebarLeft/WorkspaceList";
import { PaneArea } from "./PaneArea";
import { TerminalPane } from "./TerminalPane";

vi.mock("../../lib/tauri", async () => (await import("../../test/terminalMocks")).ipc);
vi.mock("@xterm/xterm", async () => ({ Terminal: (await import("../../test/terminalMocks")).FakeTerminal }));
vi.mock("@xterm/addon-fit", async () => ({ FitAddon: (await import("../../test/terminalMocks")).FakeFitAddon }));
vi.mock("@xterm/addon-web-links", async () => ({ WebLinksAddon: (await import("../../test/terminalMocks")).FakeAddon }));
vi.mock("@xterm/addon-webgl", async () => ({ WebglAddon: (await import("../../test/terminalMocks")).FakeAddon }));

const nas = { id: "m1", name: "nas", destination: "leo@nas", port: 2222 };
const target = { destination: "leo@nas", port: 2222, resume: false };
const taken = { ...target, resume: true };

const state = () => useAppStore.getState();
const group = () => screen.getByRole("group", { name: "nas" });

function open() {
  return render(
    <>
      <WorkspaceList />
      <PaneArea />
    </>,
  );
}

async function newRemoteTerminal(): Promise<string> {
  await userEvent.click(screen.getByRole("button", { name: "New terminal on nas" }));
  await waitFor(() => expect(ipc.ptySpawn).toHaveBeenCalled());
  return state().tabs.at(-1)?.id ?? "";
}

beforeEach(() => {
  resetTerminalMocks();
  useAppStore.setState(useAppStore.getInitialState(), true);
  useAppStore.setState({ machines: [nas] });
  fit.dimensions = { cols: 80, rows: 24 };
});

describe("terminals on another machine", () => {
  it("are opened from the group of the machine, on that machine", async () => {
    open();

    await newRemoteTerminal();

    expect(ipc.ptySpawn).toHaveBeenCalledWith(expect.any(String), "", 80, 24, target);
    expect(within(group()).getByRole("button", { name: /Terminal 1/ })).toBeInTheDocument();
    expect(ipc.homeDir).not.toHaveBeenCalled();
  });

  it("leave local terminals as they were", async () => {
    open();

    await userEvent.click(screen.getByRole("button", { name: "New terminal" }));
    await waitFor(() => expect(ipc.ptySpawn).toHaveBeenCalled());

    expect(ipc.ptySpawn).toHaveBeenCalledWith(expect.any(String), "/home/user", 80, 24, null);
  });

  it("end there when their tab is closed", async () => {
    open();
    const tab = await newRemoteTerminal();

    act(() => state().closeTab(tab));

    expect(ipc.ptyKill).toHaveBeenCalled();
    expect(ipc.ptyDetach).not.toHaveBeenCalled();
  });

  it("keep running there when the machine is removed", async () => {
    open();
    await newRemoteTerminal();

    act(() => state().removeMachine("m1"));

    expect(ipc.ptyDetach).toHaveBeenCalled();
    expect(ipc.ptyKill).not.toHaveBeenCalled();
    expect(state().tabs).toEqual([]);
    expect(screen.queryByRole("group", { name: "nas" })).not.toBeInTheDocument();
  });

  it("say when the connection is lost, and when it is back", async () => {
    open();
    await newRemoteTerminal();

    act(() => ipc.linkHandlers[0]({ state: "reconnecting", reason: "connection lost" }));
    expect(screen.getByRole("status")).toHaveTextContent("Reconnecting");
    act(() => ipc.linkHandlers[0]({ state: "connected" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    act(() => ipc.linkHandlers[0]({ state: "failed", reason: "opened somewhere else" }));
    expect(screen.getByRole("alert")).toHaveTextContent("opened somewhere else");
  });
});

describe("the header over a remote terminal", () => {
  it("drops the buttons of the project seen before", async () => {
    ipc.gitStatus.mockResolvedValue({ branch: "main", upstream: null, ahead: 0, behind: 0, files: [] } as never);
    render(<TerminalPane />);
    act(() => state().addWorkspace("/code/api"));
    expect(await screen.findByRole("button", { name: /git/i })).toBeInTheDocument();

    act(() => state().selectWorkspace("m1"));

    expect(screen.queryByRole("button", { name: /git/i })).not.toBeInTheDocument();
  });
});

describe("the sessions left on a machine", () => {
  it("come back without taking the focus, under their own ids", async () => {
    ipc.machineSessions.mockResolvedValue(["s1", "s2"]);
    state().addTab();
    const local = state().activeTabId;
    open();

    await act(() => restoreSessions(nas));

    await waitFor(() => expect(ipc.ptySpawn).toHaveBeenCalledWith("s2", "", 80, 24, taken));
    expect(ipc.ptySpawn).toHaveBeenCalledWith("s1", "", 80, 24, taken);
    expect(state().activeTabId).toBe(local);
    expect(within(group()).getAllByRole("listitem")).toHaveLength(2);
  });

  it("keep their size while they are not on screen", async () => {
    ipc.machineSessions.mockResolvedValue(["s1"]);
    fit.dimensions = { cols: 0, rows: 0 };
    open();

    await act(() => restoreSessions(nas));

    await waitFor(() => expect(ipc.ptySpawn).toHaveBeenCalledWith("s1", "", 0, 0, taken));
    expect(ipc.ptyResize).not.toHaveBeenCalled();
  });

  it("are not taken up twice, nor once closed", async () => {
    ipc.machineSessions.mockResolvedValue(["s1"]);
    open();
    await act(() => restoreSessions(nas));
    await act(() => restoreSessions(nas));
    expect(state().tabs).toHaveLength(1);

    act(() => state().closeTab(state().tabs[0].id));
    await act(() => restoreSessions(nas));

    expect(state().tabs).toEqual([]);
  });

  it("come back again after the machine is removed and added", async () => {
    ipc.machineSessions.mockResolvedValue(["s1"]);
    open();
    await act(() => restoreSessions(nas));

    act(() => state().removeMachine("m1"));
    act(() => useAppStore.setState({ machines: [nas] }));
    await act(() => restoreSessions(nas));

    expect(state().tabs.map((tab) => tab.sessionId)).toEqual(["s1"]);
  });

  it("are asked for again by choosing the machine, which says what failed", async () => {
    ipc.machineSessions.mockRejectedValue("connection refused");
    open();

    await userEvent.click(within(group()).getByRole("button", { name: "nas" }));

    expect(ipc.machineSessions).toHaveBeenCalledWith("leo@nas", 2222);
    expect(await screen.findByRole("alert")).toHaveTextContent("connection refused");
  });
});
