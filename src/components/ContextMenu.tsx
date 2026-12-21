import { ChevronRight, type LucideIcon } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { useDismiss } from "../lib/useDismiss";

/** Kept free between the menu and the edge of the window. */
const MARGIN = 8;

interface ItemProps {
  icon: LucideIcon;
  label: string;
  /** Shown at the end: an id, a branch or the keys that do the same. */
  hint?: string;
  disabled?: boolean;
  /** For what cannot be taken back easily. */
  danger?: boolean;
  /** Set on an entry that opens a list of its own: whether it is open. */
  expanded?: boolean;
  onPick: () => void;
}

export function MenuItem({ icon: Icon, label, hint, disabled, danger, expanded, onPick }: ItemProps) {
  const opens = expanded !== undefined;
  return (
    <button type="button" role="menuitem" aria-haspopup={opens ? "menu" : undefined} aria-expanded={expanded} disabled={disabled} className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-hover disabled:opacity-40 disabled:hover:bg-transparent ${danger ? "text-red-400" : ""}`} onClick={onPick}>
      <Icon size={14} className={`shrink-0 ${danger ? "" : "text-muted"}`} aria-hidden />
      {label}
      {hint && <span className="ml-auto max-w-40 truncate pl-3 font-mono text-xs text-muted">{hint}</span>}
      {opens && <ChevronRight size={14} className="ml-auto text-muted" aria-hidden />}
    </button>
  );
}

interface Props {
  label: string;
  /** Where the pointer was. */
  at: { x: number; y: number };
  /** `end` puts the menu's right edge there, so it opens leftwards. */
  align?: "start" | "end";
  onClose: () => void;
  children: ReactNode;
}

/** A menu at the pointer, closed by Escape or a click elsewhere. */
export function ContextMenu({ label, at, align = "start", onClose, children }: Props) {
  const menu = useRef<HTMLDivElement>(null);
  useDismiss(menu, true, onClose);

  useLayoutEffect(() => {
    const box = menu.current;
    if (!box) return;
    // Inside the window, however large the text makes it.
    const left = align === "end" ? at.x - box.offsetWidth : at.x;
    box.style.left = `${Math.max(0, Math.min(left, window.innerWidth - box.offsetWidth - MARGIN))}px`;
    box.style.top = `${Math.max(0, Math.min(at.y, window.innerHeight - box.offsetHeight - MARGIN))}px`;
    // Keys must reach the menu, not the terminal that had the focus.
    box.focus();
  }, [at.x, at.y, align]);

  return (
    <div ref={menu} role="menu" tabIndex={-1} aria-label={label} className="fixed z-30 min-w-56 whitespace-nowrap rounded-lg border border-border bg-surface p-1 font-normal text-fg shadow-lg outline-none">
      {children}
    </div>
  );
}
