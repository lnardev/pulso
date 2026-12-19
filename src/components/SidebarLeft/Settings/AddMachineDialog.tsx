import { X } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { machineCheck, type SshAlias, sshAliases } from "../../../lib/tauri";
import { useAppStore } from "../../../store/useAppStore";
import { BUTTON, FIELD } from "./controls";

const LAST_PORT = 65535;

/** `null` leaves the port to the ssh configuration; `undefined` is not a port. */
function parsePort(text: string): number | null | undefined {
  if (text.trim() === "") return null;
  const port = Number(text);
  return Number.isInteger(port) && port >= 1 && port <= LAST_PORT ? port : undefined;
}

/** Saves a machine once `ssh` has reached it, unless the dialog has closed by then. */
function useAdding(onAdded: () => void) {
  const [connecting, setConnecting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const add = async (destination: string, port: number | null): Promise<void> => {
    const { machines, addMachine } = useAppStore.getState();
    const known = machines.find((machine) => machine.destination === destination && machine.port === port);
    if (known) return setError(`${known.name} is already added.`);
    setError(null);
    setConnecting(destination);
    try {
      await machineCheck(destination, port);
      if (!open.current) return;
      addMachine(destination, destination, port);
      onAdded();
    } catch (reason) {
      if (open.current) setError(String(reason));
    } finally {
      if (open.current) setConnecting(null);
    }
  };

  return { connecting, error, setError, add };
}

/** Before Settings hears it, so that Escape closes only this dialog. */
function useEscapeFirst(onEscape: () => void): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onEscape();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onEscape]);
}

function useAliases(): SshAlias[] {
  const [aliases, setAliases] = useState<SshAlias[]>([]);
  useEffect(() => {
    let current = true;
    sshAliases()
      .then((found) => {
        if (current) setAliases(found);
      })
      // Without them the destination can still be typed.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, []);
  return aliases;
}

function AliasList({ disabled, onAdd }: { disabled: boolean; onAdd: (name: string) => void }) {
  const aliases = useAliases();
  if (aliases.length === 0) return null;
  return (
    <section className="mb-5">
      <h3 className="mb-2 text-sm font-medium text-fg">From your ssh config</h3>
      <div className="max-h-48 divide-y divide-border overflow-y-auto rounded-xl border border-border bg-surface">
        {aliases.map(({ name, address }) => (
          <div key={name} role="group" aria-label={name} className="flex items-center justify-between gap-3 px-4 py-2">
            <div className="min-w-0">
              <p className="truncate text-sm text-fg">{name}</p>
              {address && <p className="truncate font-mono text-xs text-muted">{address}</p>}
            </div>
            <button type="button" className={BUTTON} aria-label={`Add ${name}`} disabled={disabled} onClick={() => onAdd(name)}>
              Add
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

interface ManualProps {
  disabled: boolean;
  onAdd: (destination: string, port: number | null) => void;
  onInvalid: (reason: string) => void;
}

function ManualForm({ disabled, onAdd, onInvalid }: ManualProps) {
  const [destination, setDestination] = useState("");
  const [portText, setPortText] = useState("");
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const port = parsePort(portText);
    if (port === undefined) return onInvalid(`The port is a number from 1 to ${LAST_PORT}.`);
    if (destination.trim() !== "") onAdd(destination.trim(), port);
  };

  return (
    <form onSubmit={submit}>
      <h3 className="mb-2 text-sm font-medium text-fg">Or type how ssh reaches it</h3>
      <div className="flex flex-wrap gap-2">
        <input type="text" aria-label="Destination" placeholder="user@host" autoFocus spellCheck={false} className={`${FIELD} flex-1`} value={destination} onChange={(event) => setDestination(event.target.value)} />
        <input type="text" aria-label="Port" placeholder="22" inputMode="numeric" className={`${FIELD} !w-20`} value={portText} onChange={(event) => setPortText(event.target.value)} />
        <button type="submit" className={BUTTON} disabled={disabled}>
          Add
        </button>
      </div>
    </form>
  );
}

export function AddMachineDialog({ onClose }: { onClose: () => void }) {
  const { connecting, error, setError, add } = useAdding(onClose);
  useEscapeFirst(onClose);
  const busy = connecting !== null;

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Add a machine" className="relative max-h-full w-[30rem] max-w-full overflow-y-auto rounded-2xl border border-border bg-bg p-6 shadow-2xl">
        <h2 className="mb-1 text-base font-medium text-fg">Add a machine</h2>
        <p className="mb-5 text-xs leading-relaxed text-muted">A VPS, a Mac mini, a box at home: Pulso reaches it over ssh, and its terminals keep running while your laptop sleeps.</p>
        <AliasList disabled={busy} onAdd={(name) => void add(name, null)} />
        <ManualForm disabled={busy} onAdd={(destination, port) => void add(destination, port)} onInvalid={setError} />
        {connecting && (
          <p role="status" className="mt-3 text-xs text-muted">
            Connecting to {connecting}…
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 select-text whitespace-pre-wrap break-words text-xs text-red-400">
            {error}
          </p>
        )}
        <button type="button" className="icon-button absolute right-3 top-3" aria-label="Cancel" onClick={onClose}>
          <X size={16} aria-hidden />
        </button>
      </div>
    </div>,
    document.body,
  );
}
