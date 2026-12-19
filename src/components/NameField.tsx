import { useRef, useState } from "react";

interface Props {
  initial: string;
  /** What the field is for, as read aloud. */
  label: string;
  /** `name` is `null` when nothing is to change; `byKey` says how the field was left. */
  onDone: (name: string | null, byKey: boolean) => void;
}

/** A name typed in the place where it is shown. */
export function NameField({ initial, label, onDone }: Props) {
  const [draft, setDraft] = useState(initial);
  // Giving the focus back blurs the field, which must not count as a second answer.
  const done = useRef(false);
  const finish = (name: string | null, byKey: boolean): void => {
    if (done.current) return;
    done.current = true;
    onDone(name, byKey);
  };

  return (
    <input
      autoFocus
      aria-label={label}
      className="h-full min-w-0 flex-1 rounded-md bg-bg px-2 text-sm text-fg"
      value={draft}
      onFocus={(event) => event.target.select()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => finish(draft.trim(), false)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== "Escape") return;
        // The focus goes back during this key press, which must not reach the terminal.
        event.preventDefault();
        finish(event.key === "Enter" ? draft.trim() : null, true);
      }}
    />
  );
}
