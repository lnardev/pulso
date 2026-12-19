/** What can be done to a machine, from the sidebar or from Settings. */
import { useAppStore } from "../store/useAppStore";
import { confirmDisconnect, confirmStop, type Machine, machineStop } from "./tauri";

/** Asks first when it has terminals open. */
export async function removeMachine({ id, name }: Machine): Promise<void> {
  const { tabs, removeMachine: remove } = useAppStore.getState();
  const inUse = tabs.some((tab) => tab.workspaceId === id && !tab.exited);
  if (!inUse || (await confirmDisconnect(name))) remove(id);
}

/** Ends every terminal there and the daemon, after asking. */
export async function stopMachine({ id, name, destination, port }: Machine): Promise<void> {
  if (!(await confirmStop(name))) return;
  const { disconnectMachine, setStopping, setNotice } = useAppStore.getState();
  // Let go first: a terminal that lost its daemon would start another to get back.
  disconnectMachine(id);
  setStopping(id, true);
  await machineStop(destination, port)
    .catch((error: unknown) => setNotice(`${name} could not be stopped. ${String(error)}`))
    .finally(() => setStopping(id, false));
}
