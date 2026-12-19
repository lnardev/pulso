import { useEffect, useState } from "react";
import { type Machine, machineCheck, type MachineProbe } from "../../lib/tauri";
import { Modal } from "../TerminalPane/Modal";

const DAEMON = { missing: "Not installed", outdated: "Another version", ready: "Installed" } as const;

type Answer = { probe: MachineProbe } | { error: string } | null;

/** What the machine says about itself, asked when the window opens. */
function useAnswer({ destination, port }: Machine): Answer {
  const [answer, setAnswer] = useState<Answer>(null);
  useEffect(() => {
    let current = true;
    machineCheck(destination, port)
      .then((probe) => {
        if (current) setAnswer({ probe });
      })
      .catch((error: unknown) => {
        if (current) setAnswer({ error: String(error) });
      });
    return () => {
      current = false;
    };
  }, [destination, port]);
  return answer;
}

function rows({ destination, port }: Machine, answer: Answer): Array<[string, string]> {
  const reached: Array<[string, string]> = [
    ["Destination", destination],
    ["Port", port === null ? "From the ssh config" : String(port)],
  ];
  if (answer === null) return [...reached, ["Status", "Checking…"]];
  if ("error" in answer) return [...reached, ["Status", "Disconnected"]];
  const { platform, daemon } = answer.probe;
  return [...reached, ["Status", "Connected"], ["System", platform ?? "Not supported"], ["Daemon", DAEMON[daemon]]];
}

export function MachineDetails({ machine, onClose }: { machine: Machine; onClose: () => void }) {
  const answer = useAnswer(machine);
  return (
    <Modal title={machine.name} onClose={onClose}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 rounded-xl border border-border bg-surface px-4 py-3 text-sm">
        {rows(machine, answer).map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-muted">{term}</dt>
            <dd className="min-w-0 select-text break-words">{value}</dd>
          </div>
        ))}
      </dl>
      {answer && "error" in answer && <p className="select-text whitespace-pre-wrap break-words text-xs text-red-400">{answer.error}</p>}
    </Modal>
  );
}
