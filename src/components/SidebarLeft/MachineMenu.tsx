import { Info, Power, RotateCw, Trash2, Unplug } from "lucide-react";
import { removeMachine, stopMachine } from "../../lib/machineActions";
import { restoreSessions } from "../../lib/remoteSessions";
import type { Machine } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";
import { ContextMenu, MenuItem } from "../ContextMenu";

/** Brings back the terminals a machine kept, saying why when it cannot. */
export function takeUp(machine: Machine): void {
  restoreSessions(machine).catch((error: unknown) => useAppStore.getState().setNotice(`${machine.name} could not be reached. ${String(error)}`));
}

interface Props {
  machine: Machine;
  at: { x: number; y: number };
  onDetails: () => void;
  onClose: () => void;
}

export function MachineMenu({ machine, at, onDetails, onClose }: Props) {
  const then = (action: () => void) => (): void => {
    onClose();
    action();
  };
  const { disconnectMachine } = useAppStore.getState();

  return (
    <ContextMenu label="Machine actions" at={at} onClose={onClose}>
      <MenuItem icon={Unplug} label="Disconnect" onPick={then(() => disconnectMachine(machine.id))} />
      <MenuItem icon={RotateCw} label="Refresh terminals" onPick={then(() => takeUp(machine))} />
      <MenuItem icon={Info} label="Details" onPick={then(onDetails)} />
      <MenuItem icon={Power} label="Stop…" onPick={then(() => void stopMachine(machine))} />
      <MenuItem icon={Trash2} label="Remove…" onPick={then(() => void removeMachine(machine))} />
    </ContextMenu>
  );
}
