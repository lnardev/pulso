import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../store/useAppStore";
import { useAppearance } from "./useAppearance";

const { setZoom } = vi.hoisted(() => ({ setZoom: vi.fn(async () => {}) }));
vi.mock("./tauri", () => ({ setZoom }));

/** A system whose colour preference the test can change. */
function fakeSystem(dark: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches: dark,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  vi.stubGlobal("matchMedia", () => query);
  return {
    listeners,
    change(next: boolean) {
      query.matches = next;
      listeners.forEach((listener) => listener());
    },
  };
}

const background = () => document.documentElement.style.getPropertyValue("--color-bg");
const set = (change: Parameters<ReturnType<typeof useAppStore.getState>["setAppearance"]>[0]) =>
  act(() => useAppStore.getState().setAppearance(change));

describe("useAppearance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
  });
  afterEach(() => void vi.unstubAllGlobals());

  it("colours the window with the chosen theme", () => {
    renderHook(useAppearance);
    expect(background()).toBe("#181b1a");

    set({ theme: "midnight", uiSize: 16 });

    expect(background()).toBe("#161820");
    expect(document.documentElement.style.getPropertyValue("--text-sm")).toBe("16px");
  });

  it("follows the system while set to System", () => {
    const system = fakeSystem(false);
    const { unmount } = renderHook(useAppearance);
    set({ theme: "system" });
    expect(background()).toBe("#ffffff");

    act(() => system.change(true));
    expect(background()).toBe("#181b1a");

    unmount();
    expect(system.listeners.size).toBe(0);
  });

  it("zooms the window, and says so when it cannot", async () => {
    renderHook(useAppearance);
    expect(setZoom).toHaveBeenLastCalledWith(1);

    setZoom.mockRejectedValueOnce("not allowed");
    set({ zoom: 130 });
    await act(async () => {});

    expect(setZoom).toHaveBeenLastCalledWith(1.3);
    expect(useAppStore.getState().notice).toContain("not allowed");
  });
});
