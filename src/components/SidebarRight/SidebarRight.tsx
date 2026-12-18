import { PanelToggle } from "../PanelToggle";

export function SidebarRight() {
  return (
    <section aria-label="Inspector" className="flex h-full flex-col bg-surface">
      <div data-tauri-drag-region className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
        <h2 className="text-sm text-muted">Files</h2>
        <PanelToggle side="right" />
      </div>
    </section>
  );
}
