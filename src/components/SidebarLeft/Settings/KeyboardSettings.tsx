import { OPTION_KEYS, type OptionKey } from "../../../lib/preferences";
import { useAppStore } from "../../../store/useAppStore";
import { Section } from "./controls";

const NAMES: Record<OptionKey, string> = {
  auto: "Automatic (Alt on US keyboards)",
  alt: "Alt",
  characters: "Types characters",
  left: "Left Option is Alt",
  right: "Right Option is Alt",
};

export function KeyboardSettings() {
  const chosen = useAppStore((state) => state.preferences.optionKey);
  const setPreferences = useAppStore((state) => state.setPreferences);

  return (
    <>
      <Section title="Option key">
        {OPTION_KEYS.map((choice) => (
          <label key={choice} className="flex items-center gap-3 px-4 py-3 text-sm text-fg">
            <input type="radio" name="option-key" className="accent-accent" checked={chosen === choice} onChange={() => setPreferences({ optionKey: choice })} />
            {NAMES[choice]}
          </label>
        ))}
      </Section>
      <p className="text-xs text-muted">Use Option for terminal shortcuts or to type accents and special characters.</p>
    </>
  );
}
