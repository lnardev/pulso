import { Check, Tag } from "lucide-react";
import { useState } from "react";
import { LABELS } from "../../lib/labels";
import type { Workspace } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";
import { MenuItem } from "../ContextMenu";

/** Moves a list that would end below the window up until it fits. */
function keepInside(list: HTMLDivElement | null): void {
  if (!list) return;
  const below = list.getBoundingClientRect().bottom - window.innerHeight;
  if (below > 0) list.style.top = `${-below - 8}px`;
}

/** "Labels", which opens the colours beside it. Several can be ticked. */
export function LabelMenu({ workspace }: { workspace: Workspace }) {
  const [open, setOpen] = useState(false);
  const toggleLabel = useAppStore((state) => state.toggleLabel);

  return (
    <div className="relative">
      <MenuItem icon={Tag} label="Labels" expanded={open} onPick={() => setOpen(!open)} />
      {open && (
        <div ref={keepInside} role="menu" aria-label="Labels" className="absolute left-full top-0 ml-2 min-w-36 rounded-lg border border-border bg-surface p-1 shadow-lg">
          {LABELS.map(({ id, name, color }) => {
            const on = workspace.labels?.includes(id) ?? false;
            return (
              <button key={id} type="button" role="menuitemcheckbox" aria-checked={on} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-hover" onClick={() => toggleLabel(workspace.id, id)}>
                <span aria-hidden="true" className={`size-3 shrink-0 rounded-full ${color}`} />
                {name}
                {on && <Check size={14} className="ml-auto text-muted" aria-hidden />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
