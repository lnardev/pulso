import { render, type RenderResult, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { SettingsDialog } from "./SettingsDialog";

const ipc = vi.hoisted(() => ({ sshAliases: vi.fn(), machineCheck: vi.fn(), machineInstall: vi.fn(), machineUninstall: vi.fn(), confirmUninstall: vi.fn(), confirmDisconnect: vi.fn(), systemFonts: vi.fn(async () => ({ all: [], mono: [] })) }));
vi.mock("../../lib/tauri", () => ipc);

const onClose = vi.fn();
const machines = () => useAppStore.getState().machines;
const nas = { id: "m1", name: "nas", destination: "nas", port: null };

const card = (name: string) => screen.getByRole("group", { name });
const dialog = () => screen.getByRole("dialog", { name: "Add a machine" });

async function openMachines(): Promise<RenderResult> {
  const view = render(<SettingsDialog onClose={onClose} />);
  await userEvent.click(screen.getByRole("tab", { name: "Machines" }));
  return view;
}

async function openAdd(): Promise<void> {
  await openMachines();
  await userEvent.click(screen.getByRole("button", { name: "Add a machine" }));
}

async function addByHand(destination: string, port = ""): Promise<void> {
  await userEvent.type(screen.getByRole("textbox", { name: "Destination" }), destination);
  if (port) await userEvent.type(screen.getByRole("textbox", { name: "Port" }), port);
  await userEvent.click(screen.getByRole("button", { name: "Add" }));
}

describe("Machines settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ipc.sshAliases.mockResolvedValue([]);
    ipc.machineCheck.mockResolvedValue({ daemon: "ready" });
    useAppStore.setState(useAppStore.getInitialState());
  });

  it("starts with only this computer, always connected", async () => {
    await openMachines();

    expect(card("This computer")).toHaveTextContent("Connected");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("No other machines yet.");
    expect(ipc.machineCheck).not.toHaveBeenCalled();
  });

  it("saves a machine typed by hand once ssh gets there", async () => {
    await openAdd();

    await addByHand("leo@10.0.0.2", "2222");

    expect(ipc.machineCheck).toHaveBeenCalledWith("leo@10.0.0.2", 2222);
    expect(machines()).toEqual([expect.objectContaining({ name: "leo@10.0.0.2", destination: "leo@10.0.0.2", port: 2222 })]);
    expect(screen.queryByRole("dialog", { name: "Add a machine" })).not.toBeInTheDocument();
    expect(await within(card("leo@10.0.0.2")).findByText("Connected")).toBeInTheDocument();
  });

  it("saves nothing when the connection fails, and says why", async () => {
    ipc.machineCheck.mockRejectedValue("Permission denied (publickey).");
    await openAdd();

    await addByHand("leo@box");

    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("Permission denied");
    expect(machines()).toEqual([]);
  });

  it.each(["0", "70000", "22a"])("does not try the port %s", async (port) => {
    await openAdd();

    await addByHand("leo@box", port);

    expect(within(dialog()).getByRole("alert")).toHaveTextContent("1 to 65535");
    expect(ipc.machineCheck).not.toHaveBeenCalled();
  });

  it("offers the names of the ssh configuration", async () => {
    ipc.sshAliases.mockResolvedValue([{ name: "oracle", address: "ubuntu@10.0.0.9" }, { name: "pi", address: null }]);
    await openAdd();
    const offered = await within(dialog()).findByRole("group", { name: "oracle" });
    expect(offered).toHaveTextContent("ubuntu@10.0.0.9");

    await userEvent.click(within(offered).getByRole("button", { name: "Add oracle" }));

    expect(ipc.machineCheck).toHaveBeenCalledWith("oracle", null);
    expect(machines()).toEqual([expect.objectContaining({ name: "oracle", destination: "oracle", port: null })]);
  });

  it("does not add the same machine twice", async () => {
    useAppStore.setState({ machines: [nas] });
    await openAdd();

    await addByHand("nas");

    expect(within(dialog()).getByRole("alert")).toHaveTextContent("already added");
    expect(machines()).toEqual([nas]);
  });

  it("shows a machine that does not answer as disconnected, and checks again", async () => {
    useAppStore.setState({ machines: [nas] });
    ipc.machineCheck.mockRejectedValueOnce("Connection refused");
    await openMachines();
    expect(await within(card("nas")).findByText("Disconnected")).toBeInTheDocument();
    expect(card("nas")).toHaveTextContent("Connection refused");

    await userEvent.click(screen.getByRole("button", { name: "Check nas again" }));

    expect(await within(card("nas")).findByText("Connected")).toBeInTheDocument();
  });

  it("forgets a removed machine", async () => {
    useAppStore.setState({ machines: [nas] });
    await openMachines();

    await userEvent.click(screen.getByRole("button", { name: "Remove nas" }));

    expect(machines()).toEqual([]);
  });

  it("closes only the dialog on Escape", async () => {
    await openAdd();

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog", { name: "Add a machine" })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", "Install"],
    ["outdated", "Update"],
  ])("offers to put the daemon on a machine where it is %s", async (daemon, action) => {
    useAppStore.setState({ machines: [nas] });
    ipc.machineCheck.mockResolvedValueOnce({ daemon });
    ipc.machineInstall.mockResolvedValue(undefined);
    await openMachines();

    await userEvent.click(await screen.findByRole("button", { name: `${action} on nas` }));

    expect(ipc.machineInstall).toHaveBeenCalledWith("nas", null);
    expect(await within(card("nas")).findByText("Connected")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: `${action} on nas` })).not.toBeInTheDocument();
  });

  it("says why an installation failed", async () => {
    useAppStore.setState({ machines: [nas] });
    ipc.machineCheck.mockResolvedValue({ daemon: "missing" });
    ipc.machineInstall.mockRejectedValue("No space left on device");
    await openMachines();

    await userEvent.click(await screen.findByRole("button", { name: "Install on nas" }));

    expect(await within(card("nas")).findByRole("alert")).toHaveTextContent("No space left");
  });

  it.each([
    [true, 1],
    [false, 0],
  ])("uninstalls only when confirmed (%s)", async (confirmed, times) => {
    useAppStore.setState({ machines: [nas] });
    ipc.confirmUninstall.mockResolvedValue(confirmed);
    ipc.machineUninstall.mockResolvedValue(undefined);
    await openMachines();

    await userEvent.click(await screen.findByRole("button", { name: "Uninstall from nas" }));

    expect(ipc.confirmUninstall).toHaveBeenCalledWith("nas");
    expect(ipc.machineUninstall).toHaveBeenCalledTimes(times);
  });

  it("keeps an installation in progress when Settings is opened again", async () => {
    useAppStore.setState({ machines: [nas] });
    ipc.machineCheck.mockResolvedValue({ daemon: "missing" });
    ipc.machineInstall.mockReturnValue(new Promise(() => {}));
    const first = await openMachines();
    await userEvent.click(await screen.findByRole("button", { name: "Install on nas" }));
    first.unmount();

    await openMachines();

    expect(await within(card("nas")).findByText("Installing…")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Install on nas" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Remove nas" })).toBeDisabled();
  });

  it.each([
    [true, 0],
    [false, 1],
  ])("asks before removing a machine with open terminals (%s)", async (confirmed, left) => {
    useAppStore.setState({ machines: [nas], activeWorkspaceId: nas.id });
    useAppStore.getState().addTab();
    ipc.confirmDisconnect.mockResolvedValue(confirmed);
    await openMachines();

    await userEvent.click(screen.getByRole("button", { name: "Remove nas" }));

    expect(ipc.confirmDisconnect).toHaveBeenCalledWith("nas");
    expect(useAppStore.getState().machines).toHaveLength(left);
  });

  it("shows a machine whose terminals are reconnecting", async () => {
    useAppStore.setState({ machines: [nas], activeWorkspaceId: nas.id });
    useAppStore.getState().addTab();
    useAppStore.getState().setLink(useAppStore.getState().tabs[0].id, { state: "reconnecting", reason: "lost" });

    await openMachines();

    expect(await within(card("nas")).findByText("Reconnecting")).toBeInTheDocument();
  });
});
