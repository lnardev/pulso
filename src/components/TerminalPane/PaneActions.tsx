import { Columns2, Ellipsis, Maximize, Minimize, Rows2 } from "lucide-react";
import { useState } from "react";
import { SPLIT_KEYS } from "../../lib/usePaneShortcuts";
import { panesOf } from "../../store/arrange";
import { useAppStore } from "../../store/useAppStore";
import { ContextMenu, MenuItem } from "../ContextMenu";

/** At the end of a pane's tab bar: maximize, once there are others, and split. */
export function PaneActions({ pane, split }: { pane: string; split: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const maximized = useAppStore((state) => panesOf(state).maximized);
  const { toggleMaximized, focusPane, splitPane } = useAppStore.getState();
  const label = maximized ? "Restore pane" : "Maximize pane";
  const Size = maximized ? Minimize : Maximize;
  const splitting = (direction: "right" | "down") => (): void => {
    setAt(null);
    focusPane(pane);
    splitPane(direction);
  };

  return (
    <>
      {split && (
        <button type="button" className="icon-button" aria-label={label} title={label} onClick={() => toggleMaximized(pane)}>
          <Size size={14} aria-hidden />
        </button>
      )}
      <button
        type="button"
        className="icon-button"
        aria-label="Pane actions"
        title="Pane actions"
        aria-haspopup="menu"
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setAt({ x: box.right, y: box.bottom });
        }}
      >
        <Ellipsis size={14} aria-hidden />
      </button>
      {at && (
        <ContextMenu label="Pane actions" at={at} align="end" onClose={() => setAt(null)}>
          <MenuItem icon={Columns2} label="Split pane right" hint={SPLIT_KEYS.right} onPick={splitting("right")} />
          <MenuItem icon={Rows2} label="Split pane down" hint={SPLIT_KEYS.down} onPick={splitting("down")} />
        </ContextMenu>
      )}
    </>
  );
}
