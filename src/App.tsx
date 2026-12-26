import { type RefObject, useEffect } from "react";
import { Group, Panel, type PanelImperativeHandle, Separator, useDefaultLayout, usePanelRef } from "react-resizable-panels";
import { AlertNotes } from "./components/AlertNotes";
import { SidebarLeft } from "./components/SidebarLeft/SidebarLeft";
import { SidebarRail } from "./components/SidebarLeft/SidebarRail";
import { InspectorRail } from "./components/SidebarRight/InspectorRail";
import { SidebarRight } from "./components/SidebarRight/SidebarRight";
import { TerminalPane } from "./components/TerminalPane/TerminalPane";
import { useAppearance } from "./lib/useAppearance";
import { useAppShortcuts } from "./lib/useAppShortcuts";
import { useArchiveShortcut } from "./lib/useArchiveShortcut";
import { useWorkspaceWatch } from "./lib/useWorkspaceWatch";
import { type PanelSide, useAppStore } from "./store/useAppStore";

function useCollapsiblePanel(side: PanelSide, ref: RefObject<PanelImperativeHandle | null>) {
  const collapsed = useAppStore((state) => (side === "left" ? state.leftCollapsed : state.rightCollapsed));
  const setPanelCollapsed = useAppStore((state) => state.setPanelCollapsed);

  // Reacts to store changes only, so mounting never overrides a restored collapsed panel.
  useEffect(
    () =>
      useAppStore.subscribe((state) => {
        const panel = ref.current;
        const next = side === "left" ? state.leftCollapsed : state.rightCollapsed;
        if (!panel || panel.isCollapsed() === next) return;
        if (next) panel.collapse();
        else panel.expand();
      }),
    [side, ref],
  );

  return {
    collapsed,
    onResize: () => {
      const panel = ref.current;
      if (panel) setPanelCollapsed(side, panel.isCollapsed());
    },
  };
}

export function App() {
  useAppearance();
  useArchiveShortcut();
  useAppShortcuts();
  useWorkspaceWatch();
  const leftRef = usePanelRef();
  const rightRef = usePanelRef();
  const left = useCollapsiblePanel("left", leftRef);
  const right = useCollapsiblePanel("right", rightRef);
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({ id: "pulso-layout", storage: window.localStorage });

  return (
    <>
      <Group orientation="horizontal" className="h-screen" defaultLayout={defaultLayout} onLayoutChanged={onLayoutChanged}>
        <Panel id="left" panelRef={leftRef} collapsible collapsedSize="48px" defaultSize="14%" minSize="180px" onResize={left.onResize}>
          {left.collapsed ? <SidebarRail /> : <SidebarLeft />}
        </Panel>
        <Separator className="separator" />
        <Panel id="center" minSize="260px">
          <TerminalPane />
        </Panel>
        <Separator className="separator" />
        <Panel id="right" panelRef={rightRef} collapsible collapsedSize="48px" defaultSize="33%" minSize="360px" onResize={right.onResize}>
          {right.collapsed ? <InspectorRail /> : <SidebarRight />}
        </Panel>
      </Group>
      <AlertNotes />
    </>
  );
}
