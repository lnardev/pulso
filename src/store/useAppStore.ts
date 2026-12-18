import { create } from "zustand";

export type PanelSide = "left" | "right";

export interface TerminalTab {
  id: string;
  number: number;
  title: string;
  exited: boolean;
}

export const tabLabel = (tab: TerminalTab): string => tab.title || `Terminal ${tab.number}`;

interface AppState {
  tabs: TerminalTab[];
  activeTabId: string | null;
  nextTabNumber: number;
  addTab: () => void;
  selectTab: (id: string) => void;
  closeTab: (id: string) => void;
  setTabTitle: (id: string, title: string) => void;
  markExited: (id: string) => void;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  toggleLeftPanel: () => void;
  toggleRightPanel: () => void;
  setPanelCollapsed: (side: PanelSide, collapsed: boolean) => void;
}

const updateTab = (tabs: TerminalTab[], id: string, change: Partial<TerminalTab>): TerminalTab[] =>
  tabs.map((tab) => (tab.id === id ? { ...tab, ...change } : tab));

export const useAppStore = create<AppState>()((set) => ({
  leftCollapsed: false,
  rightCollapsed: false,
  tabs: [],
  activeTabId: null,
  nextTabNumber: 1,
  addTab: () =>
    set((state) => {
      const tab: TerminalTab = { id: crypto.randomUUID(), number: state.nextTabNumber, title: "", exited: false };
      return { tabs: [...state.tabs, tab], activeTabId: tab.id, nextTabNumber: state.nextTabNumber + 1 };
    }),
  selectTab: (id) => set({ activeTabId: id }),
  closeTab: (id) =>
    set((state) => {
      const index = state.tabs.findIndex((tab) => tab.id === id);
      const tabs = state.tabs.filter((tab) => tab.id !== id);
      if (state.activeTabId !== id) return { tabs };
      const neighbour = tabs[Math.max(index - 1, 0)];
      return { tabs, activeTabId: neighbour?.id ?? null };
    }),
  setTabTitle: (id, title) => set((state) => ({ tabs: updateTab(state.tabs, id, { title }) })),
  markExited: (id) => set((state) => ({ tabs: updateTab(state.tabs, id, { exited: true }) })),
  toggleLeftPanel: () => set((state) => ({ leftCollapsed: !state.leftCollapsed })),
  toggleRightPanel: () => set((state) => ({ rightCollapsed: !state.rightCollapsed })),
  setPanelCollapsed: (side, collapsed) =>
    set(side === "left" ? { leftCollapsed: collapsed } : { rightCollapsed: collapsed }),
}));
