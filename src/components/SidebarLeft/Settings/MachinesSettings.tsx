import { Plus, RotateCw, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { type Machine, machineCheck } from "../../../lib/tauri";
import { useAppStore } from "../../../store/useAppStore";
import { AddMachineDialog } from "./AddMachineDialog";
import { BUTTON, Section } from "./controls";

type Reach = { state: "checking" } | { state: "connected" } | { state: "disconnected"; reason: string };

const BADGES: Record<Reach["state"], { text: string; tone: string }> = {
  checking: { text: "Checking…", tone: "border-border text-muted" },
  connected: { text: "Connected", tone: "border-green-600/40 bg-green-500/10 text-green-600" },
  disconnected: { text: "Disconnected", tone: "border-amber-600/40 bg-amber-500/10 text-amber-600" },
};

/** Whether `ssh` gets there now, asked again on `recheck`. */
function useReach({ destination, port }: Machine) {
  const [attempt, setAttempt] = useState(0);
  const [reach, setReach] = useState<Reach>({ state: "checking" });

  useEffect(() => {
    let current = true;
    setReach({ state: "checking" });
    machineCheck(destination, port)
      .then(() => {
        if (current) setReach({ state: "connected" });
      })
      .catch((error: unknown) => {
        if (current) setReach({ state: "disconnected", reason: String(error) });
      });
    return () => {
      current = false;
    };
  }, [destination, port, attempt]);

  return { reach, recheck: () => setAttempt((previous) => previous + 1) };
}

function Card({ name, detail, reach, children }: { name: string; detail?: string; reach: Reach; children?: ReactNode }) {
  const badge = BADGES[reach.state];
  return (
    <div role="group" aria-label={name} className="px-4 py-3">
      <div className="flex items-center gap-3">
        <div className="mr-auto min-w-0">
          <p className="truncate text-sm font-medium text-fg">{name}</p>
          {detail && <p className="truncate font-mono text-xs text-muted">{detail}</p>}
        </div>
        <span className={`rounded-full border px-2.5 py-0.5 text-xs ${badge.tone}`}>{badge.text}</span>
        {children}
      </div>
      {reach.state === "disconnected" && <p className="mt-2 select-text whitespace-pre-wrap break-words text-xs text-muted">{reach.reason}</p>}
    </div>
  );
}

function RemoteCard({ machine }: { machine: Machine }) {
  const removeMachine = useAppStore((state) => state.removeMachine);
  const { reach, recheck } = useReach(machine);
  const detail = machine.port === null ? undefined : `port ${machine.port}`;

  return (
    <Card name={machine.name} detail={detail} reach={reach}>
      <button type="button" className="icon-button" aria-label={`Check ${machine.name} again`} disabled={reach.state === "checking"} onClick={recheck}>
        <RotateCw size={14} aria-hidden />
      </button>
      <button type="button" className="icon-button" aria-label={`Remove ${machine.name}`} onClick={() => removeMachine(machine.id)}>
        <Trash2 size={14} aria-hidden />
      </button>
    </Card>
  );
}

export function MachinesSettings() {
  const machines = useAppStore((state) => state.machines);
  const [adding, setAdding] = useState(false);

  return (
    <>
      <Section title="Machines" hint="Your computers, reached over ssh. Their terminals keep running when you disconnect.">
        <Card name="This computer" reach={{ state: "connected" }} />
        {machines.map((machine) => (
          <RemoteCard key={machine.id} machine={machine} />
        ))}
      </Section>
      {machines.length === 0 && <p className="mb-3 text-sm text-muted">No other machines yet.</p>}
      <button type="button" className={`${BUTTON} flex items-center gap-2`} onClick={() => setAdding(true)}>
        <Plus size={14} aria-hidden />
        Add a machine
      </button>
      {adding && <AddMachineDialog onClose={() => setAdding(false)} />}
    </>
  );
}
