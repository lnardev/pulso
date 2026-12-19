import { ArrowLeftToLine, ArrowRightToLine, Copy, CopyX, Pencil, X } from "lucide-react";
import { copy } from "../../lib/copy";
import { ContextMenu, MenuItem } from "../ContextMenu";
import type { BarTab } from "./useBarTabs";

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
  const tab = tabs[index];
  const left = tabs.slice(0, index);
  const right = tabs.slice(index + 1);
  const then = (action: () => void) => (): void => {
    onClose();
    action();
  };
  const closing = (those: BarTab[]) => ({ disabled: those.length === 0, onPick: then(() => closeAll(those, tab)) });
  const { label, value, hint } = tab.copy;

  return (
    <ContextMenu label="Tab actions" at={at} onClose={onClose}>
      <MenuItem icon={Copy} label={label} hint={hint} disabled={value === null} onPick={then(() => copy(value ?? ""))} />
      {tab.rename && <MenuItem icon={Pencil} label="Rename" onPick={onRename} />}
      <hr className="my-1 border-border" />
      <MenuItem icon={ArrowLeftToLine} label="Close to the left" {...closing(left)} />
      <MenuItem icon={ArrowRightToLine} label="Close to the right" {...closing(right)} />
      <MenuItem icon={CopyX} label="Close other tabs" {...closing([...left, ...right])} />
      <MenuItem icon={X} label="Close" onPick={then(tab.close)} />
    </ContextMenu>
  );
}
