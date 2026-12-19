import { useState } from "react";
import { EDITORS } from "../../../lib/editors";
import { useAppStore } from "../../../store/useAppStore";
import { ExactStatus } from "../ExactStatus";
import { FIELD, Row, Section } from "./controls";

export function GeneralSettings() {
  const { ide, shell, setIde, setShell } = useAppStore();
  const [draft, setDraft] = useState(shell ?? "");
  const commit = (): void => setShell(draft.trim() || null);

  return (
    <>
      <Section title="Tools">
        <Row label="Editor" hint="Where projects and files are opened.">
          <select aria-label="Editor" className={FIELD} value={ide ?? ""} onChange={(event) => setIde(event.target.value || null)}>
            <option value="">Default</option>
            {Object.entries(EDITORS).map(([command, name]) => (
              <option key={command} value={command}>
                {name}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Shell" hint="Applies to new terminals.">
          <input
            type="text"
            aria-label="Shell"
            className={FIELD}
            placeholder="Default ($SHELL)"
            spellCheck={false}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => event.key === "Enter" && commit()}
          />
        </Row>
      </Section>
      <div className="text-xs text-muted">
        <ExactStatus />
      </div>
    </>
  );
}
