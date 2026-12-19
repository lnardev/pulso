/** Takes up again the terminals that machines kept running. */
import { useAppStore } from "../store/useAppStore";
import { type Machine, machineSessions } from "./tauri";

export async function restoreSessions({ id, destination, port }: Machine): Promise<void> {
  const before = useAppStore.getState();
  if (before.stopping.has(id)) return;
  const sessionIds = await machineSessions(destination, port);
  const { releases, resumeSessions } = useAppStore.getState();
  // Disconnected or stopped meanwhile: the answer is about what was let go.
  if (releases[id] === before.releases[id]) resumeSessions(id, sessionIds);
}

/**
 * Asks every machine, now and as machines are added, without anyone waiting.
 * One that cannot be reached is asked again when it is chosen.
 */
export function followRemoteSessions(): () => void {
  // Settings shows why a machine cannot be reached.
  const restore = (machine: Machine): void => void restoreSessions(machine).catch(() => {});
  useAppStore.getState().machines.forEach(restore);
  return useAppStore.subscribe((state, previous) => {
    state.machines.filter((machine) => !previous.machines.includes(machine)).forEach(restore);
  });
}
