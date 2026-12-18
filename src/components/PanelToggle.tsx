import { PanelLeft, PanelRight } from "lucide-react";
import { type PanelSide, useAppStore } from "../store/useAppStore";

export function PanelToggle({ side }: { side: PanelSide }) {
  const collapsed = useAppStore((state) => (side === "left" ? state.leftCollapsed : state.rightCollapsed));
  const toggle = useAppStore((state) => (side === "left" ? state.toggleLeftPanel : state.toggleRightPanel));
  const Icon = side === "left" ? PanelLeft : PanelRight;
  const label = `${collapsed ? "Show" : "Hide"} ${side} panel`;

  return (
    <button type="button" className="icon-button" aria-label={label} title={label} onClick={toggle}>
      <Icon size={16} aria-hidden />
    </button>
  );
}
