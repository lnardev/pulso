import { Bell, Info, Keyboard, Monitor, Palette, Plug, SlidersHorizontal, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { createPortal } from "react-dom";
import { isMac } from "../../lib/optionKey";
import { useEscape } from "../../lib/useEscape";
import { AboutSettings } from "./Settings/AboutSettings";
import { AlertSettings } from "./Settings/AlertSettings";
import { FontSection } from "./Settings/FontSection";
import { GeneralSettings } from "./Settings/GeneralSettings";
import { IntegrationSettings } from "./Settings/IntegrationSettings";
import { KeyboardSettings } from "./Settings/KeyboardSettings";
import { MachinesSettings } from "./Settings/MachinesSettings";
import { SyntaxSection } from "./Settings/SyntaxSection";
import { ThemeSection } from "./Settings/ThemeSection";

const TABS = [
  { id: "look", label: "Look", icon: Palette },
  { id: "keyboard", label: "Keyboard", icon: Keyboard },
  { id: "machines", label: "Machines", icon: Monitor },
  { id: "alerts", label: "Alerts", icon: Bell },
  { id: "general", label: "General", icon: SlidersHorizontal },
  { id: "integrations", label: "Integrations", icon: Plug },
  { id: "about", label: "About", icon: Info },
] as const;

type TabId = (typeof TABS)[number]["id"];

const PANELS: Record<TabId, () => ReactNode> = {
  look: () => (
    <>
      <ThemeSection />
      <FontSection />
      <SyntaxSection />
    </>
  ),
  keyboard: () => <KeyboardSettings />,
  machines: () => <MachinesSettings />,
  alerts: () => <AlertSettings />,
  general: () => <GeneralSettings />,
  integrations: () => <IntegrationSettings />,
  about: () => <AboutSettings />,
};

function Sidebar({ active, onSelect }: { active: TabId; onSelect: (tab: TabId) => void }) {
  return (
    <div className="flex w-44 shrink-0 flex-col gap-3 border-r border-border p-3">
      <h2 className="px-2 text-base font-medium text-fg">Settings</h2>
      <div role="tablist" aria-label="Settings sections" aria-orientation="vertical" className="flex flex-col gap-1">
        {/* The Option key only exists on a Mac. */}
        {TABS.filter((tab) => tab.id !== "keyboard" || isMac()).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={id === active}
            className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-sm ${id === active ? "bg-hover text-fg" : "text-muted hover:text-fg"}`}
            onClick={() => onSelect(id)}
          >
            <Icon size={14} aria-hidden />
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<TabId>("look");
  useEscape(onClose);
  const closeFromOutside = (): void => {
    // A field being written saves when it loses focus, which closing first would skip.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    onClose();
  };

  // In the body, so it is centred on the window and not on the panel that opened it.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onPointerDown={(event) => event.target === event.currentTarget && closeFromOutside()}>
      <div role="dialog" aria-modal="true" aria-label="Settings" className="relative flex h-[38rem] max-h-full w-[54rem] max-w-full overflow-hidden rounded-2xl border border-border bg-bg shadow-2xl">
        <Sidebar active={tab} onSelect={setTab} />
        <div role="tabpanel" className="min-w-0 flex-1 overflow-y-auto px-6 pb-2 pt-12">
          {PANELS[tab]()}
        </div>
        <button type="button" autoFocus className="icon-button absolute right-3 top-3" aria-label="Close" onClick={onClose}>
          <X size={16} aria-hidden />
        </button>
      </div>
    </div>,
    document.body,
  );
}
