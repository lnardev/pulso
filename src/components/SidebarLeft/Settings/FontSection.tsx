import { useEffect, useState } from "react";
import { type Appearance, DEFAULT_APPEARANCE, LIMITS } from "../../../lib/appearance";
import { type SystemFonts, systemFonts } from "../../../lib/tauri";
import { terminalOptions, THEMES } from "../../../lib/themes";
import { useAppStore } from "../../../store/useAppStore";
import { BUTTON, FIELD, Row, Section, Stepper } from "./controls";

/** The installed fonts, read each time the settings open. */
function useSystemFonts(): { fonts: SystemFonts; error: string | null } {
  const [fonts, setFonts] = useState<SystemFonts>({ all: [], mono: [] });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    systemFonts()
      .then((found) => {
        if (current) setFonts(found);
      })
      .catch((failure: unknown) => {
        if (current) setError(String(failure));
      });
    return () => {
      current = false;
    };
  }, []);

  return { fonts, error };
}

interface FontSelectProps {
  label: string;
  value: string;
  groups: ReadonlyArray<readonly [string, string[]]>;
  onChange: (font: string) => void;
}

function FontSelect({ label, value, groups, onChange }: FontSelectProps) {
  const listed = groups.some(([, names]) => names.includes(value));

  return (
    <select aria-label={label} className={FIELD} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">System default</option>
      {/* A font saved before, or on another computer, is not forgotten. */}
      {value !== "" && !listed && <option value={value}>{value}</option>}
      {groups.map(
        ([title, names]) =>
          names.length > 0 && (
            <optgroup key={title} label={title}>
              {names.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </optgroup>
          ),
      )}
    </select>
  );
}

type Sized = "uiSize" | "uiWeight" | "uiBrightness" | "contentSize" | "fontSize" | "codeSize" | "treeSize" | "fontWeight" | "lineHeight" | "zoom";

function Size({ field, name, suffix }: { field: Sized; name: string; suffix?: string }) {
  const value = useAppStore((state) => state.appearance[field]);
  const setAppearance = useAppStore((state) => state.setAppearance);
  const change = (size: number): void => setAppearance({ [field]: size } as Partial<Appearance>);

  return <Stepper name={name} suffix={suffix} value={value} limits={LIMITS[field]} onChange={change} />;
}

function Fonts() {
  const { fonts, error } = useSystemFonts();
  const uiFont = useAppStore((state) => state.appearance.uiFont);
  const setAppearance = useAppStore((state) => state.setAppearance);

  return (
    <Section title="Fonts">
      {error && (
        <p role="alert" className="px-4 py-3 text-xs text-red-400">
          Installed fonts could not be listed. {error}
        </p>
      )}
      <Row label="Interface font" hint="Used across the app.">
        <FontSelect label="Interface font" value={uiFont} groups={[["Installed fonts", fonts.all]]} onChange={(font) => setAppearance({ uiFont: font })} />
      </Row>
      <Row label="Interface size" hint="Used for navigation, controls and labels.">
        <Size field="uiSize" name="interface size" suffix="px" />
      </Row>
      <Row label="Interface weight" hint="How heavy the text of the app is.">
        <Size field="uiWeight" name="interface weight" />
      </Row>
      <Row label="Text brightness" hint="How white the text of the app is. The terminal keeps its colours.">
        <Size field="uiBrightness" name="text brightness" suffix="%" />
      </Row>
      <Row label="Content size" hint="Used for rendered Markdown.">
        <Size field="contentSize" name="content size" suffix="px" />
      </Row>
      <CodeRows fonts={fonts} />
      <TerminalRows />
    </Section>
  );
}

/** Code, diffs and terminals share a font, each has its own size; monospaced fonts come first. */
function CodeRows({ fonts }: { fonts: SystemFonts }) {
  const fontFamily = useAppStore((state) => state.appearance.fontFamily);
  const setAppearance = useAppStore((state) => state.setAppearance);
  const others = fonts.all.filter((name) => !fonts.mono.includes(name));

  return (
    <>
      <Row label="Code font" hint="Used in code, diffs and the terminal.">
        <FontSelect label="Code font" value={fontFamily} groups={[["Monospaced", fonts.mono], ["Other fonts", others]]} onChange={(font) => setAppearance({ fontFamily: font })} />
      </Row>
      <Row label="Files and changes size" hint="Used for the code in Files and the diffs in Changes.">
        <Size field="codeSize" name="files and changes size" suffix="px" />
      </Row>
      <Row label="File tree size" hint="Used for the names in Files and in its search.">
        <Size field="treeSize" name="file tree size" suffix="px" />
      </Row>
      <Row label="Terminal size" hint="Used for terminal output.">
        <Size field="fontSize" name="terminal size" suffix="px" />
      </Row>
    </>
  );
}

function TerminalRows() {
  const appearance = useAppStore((state) => state.appearance);
  const bold = terminalOptions(appearance, THEMES.dark).fontWeightBold;

  return (
    <>
      <Row label="Terminal font weight" hint={`Bold text is ${bold}.`}>
        <Size field="fontWeight" name="font weight" />
      </Row>
      <Row label="Terminal line height">
        <Size field="lineHeight" name="line height" suffix="%" />
      </Row>
    </>
  );
}

export function FontSection() {
  const setAppearance = useAppStore((state) => state.setAppearance);

  return (
    <>
      <Fonts />
      <Section title="Layout">
        <Row label="Zoom" hint="Everything: terminals, panels, text.">
          <Size field="zoom" name="zoom" suffix="%" />
          <button type="button" className={BUTTON} aria-label="Reset zoom" onClick={() => setAppearance({ zoom: DEFAULT_APPEARANCE.zoom })}>
            Reset
          </button>
        </Row>
      </Section>
    </>
  );
}
