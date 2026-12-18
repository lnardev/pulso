import { DARK_THEMES, type DarkTheme, MODES } from "../../../lib/appearance";
import { type Theme, THEMES } from "../../../lib/themes";
import { useAppStore } from "../../../store/useAppStore";
import { Row, Section } from "./controls";

const MODE_NAMES = { system: "System", light: "Light", dark: "Dark" } as const;
const SAMPLE_COLORS = ["#8ab4f8", "#f28b82", "#81c995", "#fdd663", "#c58af9"];

function Swatch({ theme, chosen, onPick }: { theme: Theme; chosen: boolean; onPick: () => void }) {
  const { blue, red, green, yellow, magenta } = theme.terminal;
  const dots = [blue, red, green, yellow, magenta].map((color, index) => color ?? SAMPLE_COLORS[index]);

  return (
    <button type="button" aria-pressed={chosen} className={`rounded-lg border-2 p-1 ${chosen ? "border-accent" : "border-transparent"}`} onClick={onPick}>
      <span aria-hidden="true" className="block w-20 rounded-md border border-border px-2 py-1.5" style={{ background: theme.colors.bg }}>
        <span className="mb-1.5 block h-0.5 w-10 rounded" style={{ background: theme.colors.fg }} />
        <span className="flex gap-1">
          {dots.map((color, index) => (
            <span key={index} className="size-1.5 rounded-full" style={{ background: color }} />
          ))}
        </span>
      </span>
      <span className="mt-1 block text-xs text-muted">{theme.name}</span>
    </button>
  );
}

export function ThemeSection() {
  const { mode, darkTheme } = useAppStore((state) => state.appearance);
  const setAppearance = useAppStore((state) => state.setAppearance);
  // Picking a theme shows it, unless the system is deciding between light and dark.
  const pickDark = (theme: DarkTheme): void => setAppearance({ darkTheme: theme, mode: mode === "system" ? mode : "dark" });

  return (
    <Section title="Theme">
      <Row label="Appearance" hint="Light or dark, or as your system is now.">
        <div className="flex gap-1 rounded-lg border border-border p-1">
          {MODES.map((option) => (
            <button key={option} type="button" aria-pressed={mode === option} className={`rounded-md px-3 py-1 text-sm ${mode === option ? "bg-hover text-fg" : "text-muted"}`} onClick={() => setAppearance({ mode: option })}>
              {MODE_NAMES[option]}
            </button>
          ))}
        </div>
      </Row>
      <Row label="Dark theme">
        {DARK_THEMES.map((id) => (
          <Swatch key={id} theme={THEMES[id]} chosen={darkTheme === id} onPick={() => pickDark(id)} />
        ))}
      </Row>
      <Row label="Light theme">
        <Swatch theme={THEMES.paper} chosen onPick={() => setAppearance({ mode: "light" })} />
      </Row>
    </Section>
  );
}
