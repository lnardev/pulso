import { useState } from "react";
import { DEFAULT_APPEARANCE, LIMITS } from "../../../lib/appearance";
import { terminalOptions, THEMES } from "../../../lib/themes";
import { useAppStore } from "../../../store/useAppStore";
import { BUTTON, FIELD, Row, Section, Stepper } from "./controls";

/** Saved when finished, so a half written name is not tried on every terminal. */
function FontField() {
  const saved = useAppStore((state) => state.appearance.fontFamily);
  const [draft, setDraft] = useState(saved);
  const commit = (): void => useAppStore.getState().setAppearance({ fontFamily: draft.trim() });

  return (
    <input
      type="text"
      aria-label="Terminal font"
      className={FIELD}
      placeholder="Default"
      spellCheck={false}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => event.key === "Enter" && commit()}
    />
  );
}

export function FontSection() {
  const appearance = useAppStore((state) => state.appearance);
  const setAppearance = useAppStore((state) => state.setAppearance);
  const bold = terminalOptions(appearance, THEMES.graphite).fontWeightBold;

  return (
    <Section title="Size and fonts">
      <Row label="Zoom" hint="Everything: terminals, panels, text.">
        <Stepper name="zoom" suffix="%" value={appearance.zoom} limits={LIMITS.zoom} onChange={(zoom) => setAppearance({ zoom })} />
        <button type="button" className={BUTTON} aria-label="Reset zoom" onClick={() => setAppearance({ zoom: DEFAULT_APPEARANCE.zoom })}>
          Reset
        </button>
      </Row>
      <Row label="Terminal font" hint="A font installed on this computer.">
        <FontField />
        <Stepper name="font size" value={appearance.fontSize} limits={LIMITS.fontSize} onChange={(fontSize) => setAppearance({ fontSize })} />
      </Row>
      <Row label="Terminal font weight" hint={`Bold text is ${bold}.`}>
        <Stepper name="font weight" value={appearance.fontWeight} limits={LIMITS.fontWeight} onChange={(fontWeight) => setAppearance({ fontWeight })} />
      </Row>
      <Row label="Terminal line height">
        <Stepper name="line height" suffix="%" value={appearance.lineHeight} limits={LIMITS.lineHeight} onChange={(lineHeight) => setAppearance({ lineHeight })} />
      </Row>
    </Section>
  );
}
