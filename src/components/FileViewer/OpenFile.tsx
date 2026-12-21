import { ExternalLink } from "lucide-react";
import { EDITORS } from "../../lib/editors";
import { useOpenInIde } from "../../lib/useOpenInIde";

/** Opens the file in the chosen editor, saying why when it cannot. */
export function OpenFile({ path }: { path: string }) {
  const { editor, error, open } = useOpenInIde();
  const label = `Open file in ${EDITORS[editor]}`;

  return (
    <>
      {error && (
        <span role="alert" title={error} className="truncate text-red-400">
          {error}
        </span>
      )}
      <button type="button" className="icon-button" aria-label={label} title={label} onClick={() => void open(path)}>
        <ExternalLink size={14} aria-hidden />
      </button>
    </>
  );
}
