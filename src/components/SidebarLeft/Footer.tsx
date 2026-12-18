import { Settings } from "lucide-react";
import { useState } from "react";
import { useAppStore } from "../../store/useAppStore";
import { SettingsDialog } from "./SettingsDialog";

export function Footer() {
  const running = useAppStore((state) => state.tabs.filter((tab) => !tab.exited).length);
  const [open, setOpen] = useState(false);

  return (
    <footer className="relative flex h-9 shrink-0 items-center justify-between border-t border-border px-3 text-xs text-muted">
      <span>{running} running</span>
      <button type="button" className="icon-button" aria-label="Settings" title="Settings" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Settings size={14} aria-hidden />
      </button>
      {open && <SettingsDialog onClose={() => setOpen(false)} />}
    </footer>
  );
}
