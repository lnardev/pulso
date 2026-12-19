import { type Chime, playSound } from "../../../lib/sounds";
import { useAppStore } from "../../../store/useAppStore";
import { BUTTON, Row, Section } from "./controls";

const EVENTS: ReadonlyArray<{ chime: Chime; label: string; button: string }> = [
  { chime: "needs", label: "An agent needs you", button: "Play the needs-you sound" },
  { chime: "done", label: "An agent finished", button: "Play the finished sound" },
];

function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-label={label} aria-checked={on} className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 ${on ? "justify-end bg-accent" : "justify-start bg-border"}`} onClick={() => onChange(!on)}>
      {/* The accent of a theme may be nearly white. */}
      <span className={`size-4 rounded-full ${on ? "bg-bg" : "bg-muted"}`} />
    </button>
  );
}

export function AlertSettings() {
  const playSounds = useAppStore((state) => state.preferences.playSounds);
  const setPreferences = useAppStore((state) => state.setPreferences);

  return (
    <Section title="Sounds">
      <Row label="Play sounds" hint="When an agent needs you, and when one finishes while you're not looking. A note shows in the corner either way.">
        <Switch label="Play sounds" on={playSounds} onChange={(on) => setPreferences({ playSounds: on })} />
      </Row>
      {EVENTS.map(({ chime, label, button }) => (
        <Row key={chime} label={label} hint="Pulso's chime">
          <button type="button" className={BUTTON} aria-label={button} onClick={() => playSound(chime)}>
            Play
          </button>
        </Row>
      ))}
    </Section>
  );
}
