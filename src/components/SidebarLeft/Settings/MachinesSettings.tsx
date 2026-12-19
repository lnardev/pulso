import { Plus, RotateCw, Trash2 } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { confirmDisconnect, confirmUninstall, type Machine, machineCheck, machineInstall, type MachineProbe, machineUninstall } from "../../../lib/tauri";
import { useAppStore } from "../../../store/useAppStore";
import { AddMachineDialog } from "./AddMachineDialog";
import { BUTTON, Section } from "./controls";

type Reach = { state: "checking" } | { state: "connected"; daemon?: MachineProbe["daemon"] } | { state: "disconnected"; reason: string };

const BADGES: Record<Reach["state"] | "reconnecting", { text: string; tone: string }> = {
  reconnecting: { text: "Reconnecting", tone: "border-amber-600/40 bg-amber-500/10 text-amber-600" },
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
      .then(({ daemon }) => {
        if (current) setReach({ state: "connected", daemon });
      })
      .catch((error: unknown) => {
        if (current) setReach({ state: "disconnected", reason: String(error) });
      });
    return () => {
      current = false;
    };
  }, [destination, port, attempt]);

  const recheck = useCallback(() => setAttempt((previous) => previous + 1), []);
  return { reach, recheck };
}

interface CardProps {
  name: string;
  detail?: string;
  reach: Reach;
  /** One of its terminals has lost the connection and is getting it back. */
  reconnecting?: boolean;
  children?: ReactNode;
}

function Card({ name, detail, reach, reconnecting, children }: CardProps) {
  const badge = BADGES[reconnecting ? "reconnecting" : reach.state];
  return (
    <div role="group" aria-label={name} className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3">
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

const INSTALL_LABELS = { missing: "Install", outdated: "Update" } as const;

/** Installs and uninstalls, one at a time, then asks the machine again. */
function useDaemonActions({ id, name, destination, port }: Machine, onDone: () => void) {
  const task = useAppStore((state) => state.machineTasks[id]);
  const { setMachineTask } = useAppStore.getState();

  const act = async (doing: string, action: () => Promise<void>): Promise<void> => {
    setMachineTask(id, { doing, failed: null });
    try {
      await action();
      setMachineTask(id, { doing: null, failed: null });
    } catch (error) {
      setMachineTask(id, { doing: null, failed: String(error) });
    }
  };
  const busy = task?.doing ?? null;

  // Also asks again when the work was started by a card since closed.
  const worked = useRef(busy);
  useEffect(() => {
    if (worked.current !== null && busy === null) onDone();
    worked.current = busy;
  }, [busy, onDone]);

  return {
    busy,
    failed: task?.failed ?? null,
    install: () => act("Installing…", () => machineInstall(destination, port)),
    uninstall: async () => {
      if (await confirmUninstall(name)) await act("Uninstalling…", () => machineUninstall(destination, port));
    },
  };
}

type Actions = ReturnType<typeof useDaemonActions>;

/** What can be done about the daemon of a machine that answers. */
function DaemonSetup({ name, daemon, actions }: { name: string; daemon: MachineProbe["daemon"]; actions: Actions }) {
  const label = daemon === "ready" ? null : INSTALL_LABELS[daemon];
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <p className="mr-auto text-xs text-muted">
        {daemon === "ready" && "Daemon installed."}
        {daemon === "missing" && "The daemon that keeps terminals running is not installed."}
        {daemon === "outdated" && "Another version of the daemon is there. Updating does not touch running terminals."}
      </p>
      {label && (
        <button type="button" className={BUTTON} aria-label={`${label} on ${name}`} disabled={actions.busy !== null} onClick={() => void actions.install()}>
          {label}
        </button>
      )}
      {daemon !== "missing" && (
        <button type="button" className={BUTTON} aria-label={`Uninstall from ${name}`} disabled={actions.busy !== null} onClick={() => void actions.uninstall()}>
          Uninstall
        </button>
      )}
    </div>
  );
}

/** Asks first when it has terminals open. */
async function remove({ id, name }: Machine): Promise<void> {
  const { tabs, removeMachine } = useAppStore.getState();
  const inUse = tabs.some((tab) => tab.workspaceId === id && !tab.exited);
  if (!inUse || (await confirmDisconnect(name))) removeMachine(id);
}

function RemoteCard({ machine }: { machine: Machine }) {
  const reconnecting = useAppStore((state) => state.tabs.some((tab) => tab.workspaceId === machine.id && state.links[tab.id]?.state === "reconnecting"));
  const { reach, recheck } = useReach(machine);
  const actions = useDaemonActions(machine, recheck);
  const detail = machine.port === null ? undefined : `port ${machine.port}`;

  return (
    <Card name={machine.name} detail={detail} reach={reach} reconnecting={reconnecting}>
      <button type="button" className="icon-button" aria-label={`Check ${machine.name} again`} disabled={reach.state === "checking"} onClick={recheck}>
        <RotateCw size={14} aria-hidden />
      </button>
      <button type="button" className="icon-button" aria-label={`Remove ${machine.name}`} disabled={actions.busy !== null} onClick={() => void remove(machine)}>
        <Trash2 size={14} aria-hidden />
      </button>
      <div className="basis-full">
        {reach.state === "connected" && reach.daemon && <DaemonSetup name={machine.name} daemon={reach.daemon} actions={actions} />}
        {actions.busy && (
          <p role="status" className="mt-2 text-xs text-muted">
            {actions.busy}
          </p>
        )}
        {actions.failed && (
          <p role="alert" className="mt-2 select-text whitespace-pre-wrap break-words text-xs text-red-400">
            {actions.failed}
          </p>
        )}
      </div>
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
