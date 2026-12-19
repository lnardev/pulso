import { SYNTAX_THEMES, type SyntaxTheme } from "../../../lib/appearance";
import { parseDiff } from "../../../lib/changes";
import { useAppStore } from "../../../store/useAppStore";
import { DiffCode } from "../../SidebarRight/Changes/DiffCode";
import { FIELD, Row, Section } from "./controls";

const NAMES: Record<SyntaxTheme, string> = {
  github: "GitHub",
  catppuccin: "Catppuccin",
  dracula: "Dracula",
  "tokyo-night": "Tokyo Night",
  one: "One",
  nord: "Nord",
  gruvbox: "Gruvbox",
  solarized: "Solarized",
};

/** Without the hunk header, which the preview does not need. */
const SAMPLE = parseDiff(
  [
    "@@ -1 +1 @@",
    " // Format a price for display",
    "-export function formatPrice(cents: number) {",
    "+export function formatPrice(cents: number): string {",
    "   const amount = cents / 100;",
    '-  return "$" + amount;',
    "+  return `$${amount.toFixed(2)}`;",
    " }",
  ].join("\n"),
).slice(1);

export function SyntaxSection() {
  const theme = useAppStore((state) => state.appearance.syntaxTheme);
  const setAppearance = useAppStore((state) => state.setAppearance);

  return (
    <Section title="Syntax">
      <Row label="Highlight theme" hint="Colours for code, independent of the app theme.">
        <select aria-label="Highlight theme" className={FIELD} value={theme} onChange={(event) => setAppearance({ syntaxTheme: event.target.value as SyntaxTheme })}>
          {SYNTAX_THEMES.map((id) => (
            <option key={id} value={id}>
              {NAMES[id]}
            </option>
          ))}
        </select>
      </Row>
      <div className="px-4 py-3">
        <p className="mb-2 text-sm text-fg">Code preview</p>
        <div className="overflow-x-auto rounded-md border border-border">
          <DiffCode lines={SAMPLE} path="price.ts" />
        </div>
      </div>
    </Section>
  );
}
