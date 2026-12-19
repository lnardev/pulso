import { ArrowLeftToLine, ArrowRightToLine, Copy, CopyX, type LucideIcon, Pencil, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { useDismiss } from "../../lib/useDismiss";
import { useAppStore } from "../../store/useAppStore";
import type { BarTab } from "./useBarTabs";

const WIDTH = 232;

interface ItemProps {
  icon: LucideIcon;
  label: string;
  hint?: string;
  disabled?: boolean;
  onPick: () => void;
}

function Item({ icon: Icon, label, hint, disabled, onPick }: ItemProps) {
  return (
    <button type="button" role="menuitem" disabled={disabled} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-hover disabled:opacity-40 disabled:hover:bg-transparent" onClick={onPick}>
      <Icon size={14} className="shrink-0 text-muted" aria-hidden />
      {label}
      {hint && <span className="ml-auto font-mono text-xs text-muted">{hint}</span>}
    </button>
  );
}

function copy(text: string): void {
  navigator.clipboard.writeText(text).catch((error: unknown) => {
    useAppStore.getState().setNotice(`Could not copy. ${String(error)}`);
  });
}

/** Closes several tabs; the one the menu is about comes forward if the one in front goes. */
function closeAll(closing: BarTab[], kept: BarTab): void {
  const losesFront = closing.some((tab) => tab.selected);
  closing.forEach((tab) => tab.close());
  if (losesFront) kept.select();
}

interface Props {
  /** Where the pointer was. */
  at: { x: number; y: number };
  tabs: BarTab[];
  index: number;
  onRename: () => void;
  onClose: () => void;
}

export function TabMenu({ at, tabs, index, onRename, onClose }: Props) {
  const menu = useRef<HTMLDivElement>(null);
  useDismiss(menu, true, onClose);
  // Keys must reach the menu, not the terminal that had the focus.
  useEffect(() => menu.current?.focus(), []);
  const tab = tabs[index];
  const left = tabs.slice(0, index);
  const right = tabs.slice(index + 1);
  const then = (action: () => void) => (): void => {
    onClose();
    action();
  };
  const closing = (those: BarTab[]) => ({ disabled: those.length === 0, onPick: then(() => closeAll(those, tab)) });
  const { label, value, hint } = tab.copy;
  const position = { left: Math.max(0, Math.min(at.x, window.innerWidth - WIDTH)), top: at.y };

  return (
    <div ref={menu} role="menu" tabIndex={-1} aria-label="Tab actions" style={position} className="fixed z-30 w-56 rounded-lg border border-border bg-surface p-1 text-fg shadow-lg outline-none">
      <Item icon={Copy} label={label} hint={hint} disabled={value === null} onPick={then(() => copy(value ?? ""))} />
      {tab.rename && <Item icon={Pencil} label="Rename" onPick={onRename} />}
      <hr className="my-1 border-border" />
      <Item icon={ArrowLeftToLine} label="Close to the left" {...closing(left)} />
      <Item icon={ArrowRightToLine} label="Close to the right" {...closing(right)} />
      <Item icon={CopyX} label="Close other tabs" {...closing([...left, ...right])} />
      <Item icon={X} label="Close" onPick={then(tab.close)} />
    </div>
  );
}
