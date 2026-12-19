import { THEME_CHOICES, type ThemeChoice } from "../../../lib/appearance";
import { type Palette, THEMES } from "../../../lib/themes";
import { useAppStore } from "../../../store/useAppStore";
import { Section } from "./controls";

/** A window in miniature: the side panel, some text and a button. */
function Miniature({ colors }: { colors: Palette }) {
  const line = (width: string, color: string) => <span className={`block h-0.5 rounded ${width}`} style={{ background: color }} />;

  return (
    <span className="flex h-full w-full" style={{ background: colors.bg }}>
      <span className="flex w-1/4 flex-col gap-1 p-1.5" style={{ background: colors.surface }}>
        {line("w-full", colors.muted)}
        {line("w-2/3", colors.muted)}
        {line("w-2/3", colors.muted)}
      </span>
      <span className="relative flex flex-1 flex-col gap-1 p-1.5">
        {line("w-2/5", colors.fg)}
        {line("w-4/5", colors.muted)}
        {line("w-3/5", colors.muted)}
        <span className="absolute bottom-1.5 right-1.5 h-1.5 w-2/5 rounded-full" style={{ background: colors.accent }} />
      </span>
    </span>
  );
}

/** Following the system shows light on one half and dark on the other. */
function Picture({ choice }: { choice: ThemeChoice }) {
  if (choice !== "system") return <Miniature colors={THEMES[choice].colors} />;
  return (
    <>
      <Miniature colors={THEMES.dark.colors} />
      <span className="absolute inset-0" style={{ clipPath: "inset(0 50% 0 0)" }}>
        <Miniature colors={THEMES.light.colors} />
      </span>
    </>
  );
}

function Card({ choice, chosen, onPick }: { choice: ThemeChoice; chosen: boolean; onPick: () => void }) {
  return (
    <button type="button" aria-pressed={chosen} className="text-left" onClick={onPick}>
      <span aria-hidden="true" className={`relative block h-16 overflow-hidden rounded-lg border-2 ${chosen ? "border-accent" : "border-border"}`}>
        <Picture choice={choice} />
      </span>
      <span className="mt-1 block text-xs text-muted">{choice === "system" ? "System" : THEMES[choice].name}</span>
    </button>
  );
}

export function ThemeSection() {
  const chosen = useAppStore((state) => state.appearance.theme);
  const setAppearance = useAppStore((state) => state.setAppearance);

  return (
    <Section title="Theme">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-3 p-4">
        {THEME_CHOICES.map((choice) => (
          <Card key={choice} choice={choice} chosen={chosen === choice} onPick={() => setAppearance({ theme: choice })} />
        ))}
      </div>
    </Section>
  );
}
