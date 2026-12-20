import { useEffect, useState } from "react";
import { appVersion, updateOpenPage } from "../../../lib/tauri";
import { BUTTON, Row, Section } from "./controls";

export function AboutSettings() {
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    appVersion()
      .then((found) => current && setVersion(found))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);

  return (
    <Section title="Pulso">
      <Row label="Version" hint="The version installed on this computer.">
        <span className="text-sm text-fg">{version ? `v${version}` : "Unknown"}</span>
      </Row>
      <Row label="What's new" hint="Opens the notes of this release on GitHub.">
        <button type="button" className={BUTTON} disabled={!version} onClick={() => version && void updateOpenPage(version)}>
          What's new
        </button>
      </Row>
    </Section>
  );
}
