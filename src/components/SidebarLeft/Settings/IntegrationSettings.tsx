import { ChevronDown, ChevronUp, ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { type Connection, integrationStatus, openInstallPage, type Provider } from "../../../lib/tauri";
import { BUTTON, Section } from "./controls";
import { ProviderIcon } from "./ProviderIcon";

interface Service {
  id: Provider;
  name: string;
  summary: string;
  signIn: string;
}

const SERVICES: readonly Service[] = [
  { id: "github", name: "GitHub", summary: "Pull requests through the gh command.", signIn: "gh auth login" },
  { id: "gitlab", name: "GitLab", summary: "Merge requests through the glab command.", signIn: "glab auth login" },
];

const WARNING_TONE = "border-amber-600/40 bg-amber-500/10 text-amber-600";
const BADGES: Record<Connection["state"], { text: string; tone: string }> = {
  connected: { text: "Connected", tone: "border-green-600/40 bg-green-500/10 text-green-600" },
  notConnected: { text: "Not connected", tone: WARNING_TONE },
  notInstalled: { text: "Not installed", tone: WARNING_TONE },
};
const CHECKING = { text: "Checking…", tone: "border-border text-muted" };

/** Asks the service's tool how it stands, `null` until it answers, again on `recheck`. */
function useConnection(provider: Provider) {
  const [attempt, setAttempt] = useState(0);
  const [connection, setConnection] = useState<Connection | null>(null);

  useEffect(() => {
    let current = true;
    setConnection(null);
    integrationStatus(provider)
      .then((found) => {
        if (current) setConnection(found);
      })
      .catch((error: unknown) => {
        if (current) setConnection({ state: "notConnected", reason: String(error) });
      });
    return () => {
      current = false;
    };
  }, [provider, attempt]);

  return { connection, recheck: () => setAttempt((previous) => previous + 1) };
}

interface SetupProps {
  service: Service;
  connection: Exclude<Connection, { state: "connected" }>;
  onRecheck: () => void;
}

/** What the tool answered, and the command that signs in. */
function SignInHint({ reason, command }: { reason: string; command: string }) {
  return (
    <>
      <pre className="max-h-32 select-text overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-muted">{reason}</pre>
      <p className="text-xs text-muted">
        Run <code className="select-text font-mono text-fg">{command}</code> in a terminal, then check again.
      </p>
    </>
  );
}

/** What to do about a service that is not ready: install its tool or sign in. */
function Setup({ service, connection, onRecheck }: SetupProps) {
  const [failed, setFailed] = useState<string | null>(null);
  const install = (): void => {
    setFailed(null);
    openInstallPage(service.id).catch((error: unknown) => setFailed(String(error)));
  };

  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3">
      {connection.state === "notConnected" && <SignInHint reason={connection.reason} command={service.signIn} />}
      {failed && (
        <p role="alert" className="select-text text-xs text-red-400">
          {failed}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {connection.state === "notInstalled" && (
          <button type="button" className={`${BUTTON} flex items-center gap-2`} onClick={install}>
            <ExternalLink size={14} aria-hidden />
            Install {service.name} CLI
          </button>
        )}
        <button type="button" className={BUTTON} onClick={onRecheck}>
          Re-check
        </button>
      </div>
    </div>
  );
}

/** A service and how it stands, opening to say what it is for. */
function ServiceRow({ service }: { service: Service }) {
  const [open, setOpen] = useState(false);
  const { connection, recheck } = useConnection(service.id);
  const badge = connection ? BADGES[connection.state] : CHECKING;
  const Chevron = open ? ChevronUp : ChevronDown;

  return (
    <div role="group" aria-label={service.name} className="px-4">
      <button type="button" aria-expanded={open} className="flex w-full items-center gap-3 py-3 text-left" onClick={() => setOpen(!open)}>
        <ProviderIcon provider={service.id} />
        <span className="mr-auto text-sm font-medium text-fg">{service.name}</span>
        <span className={`rounded-full border px-2.5 py-0.5 text-xs ${badge.tone}`}>{badge.text}</span>
        <Chevron size={14} className="text-muted" aria-hidden />
      </button>
      {open && (
        <div className="flex flex-col gap-3 pb-3 pl-8">
          <p className="text-xs text-muted">{service.summary}</p>
          {connection && connection.state !== "connected" && <Setup service={service} connection={connection} onRecheck={recheck} />}
        </div>
      )}
    </div>
  );
}

export function IntegrationSettings() {
  return (
    <Section title="Review providers" hint="Where pull and merge requests are opened.">
      {SERVICES.map((service) => (
        <ServiceRow key={service.id} service={service} />
      ))}
    </Section>
  );
}
