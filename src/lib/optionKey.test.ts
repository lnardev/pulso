import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../store/useAppStore";
import { followKeyboardLayout, isUsLayout, optionKeyHandler } from "./optionKey";

const ipc = vi.hoisted(() => ({ keyboardLayout: vi.fn() }));
vi.mock("./tauri", () => ipc);

const press = (code: string, altKey: boolean, type = "keydown") => new KeyboardEvent(type, { code, altKey });

function terminalWith(optionKey: "auto" | "alt" | "characters" | "left" | "right", usLayout = false) {
  useAppStore.getState().setPreferences({ optionKey });
  useAppStore.getState().setUsLayout(usLayout);
  const terminal = { options: { macOptionIsMeta: false } };
  const handle = optionKeyHandler(terminal);
  return {
    /** Whether Option acts as Alt for this key; the handler never swallows it. */
    meta(event: KeyboardEvent): boolean {
      expect(handle(event)).toBe(true);
      return terminal.options.macOptionIsMeta;
    },
  };
}

describe("Option key", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  it.each([
    ["alt", false, true],
    ["characters", true, false],
    ["auto", true, true],
    ["auto", false, false],
  ] as const)("set to %s on a US layout: %s, acts as Alt: %s", (choice, usLayout, expected) => {
    expect(terminalWith(choice, usLayout).meta(press("KeyB", true))).toBe(expected);
  });

  it.each([
    ["left", "AltLeft", "AltRight"],
    ["right", "AltRight", "AltLeft"],
  ] as const)("set to %s, tells the two Option keys apart", (choice, own, other) => {
    const terminal = terminalWith(choice);

    terminal.meta(press(own, true));
    expect(terminal.meta(press("KeyB", true))).toBe(true);
    terminal.meta(press(own, false, "keyup"));

    terminal.meta(press(other, true));
    expect(terminal.meta(press("KeyB", true))).toBe(false);
  });

  it("forgets an Option key released while the terminal was not listening", () => {
    const terminal = terminalWith("left");
    terminal.meta(press("AltLeft", true));
    terminal.meta(press("KeyA", false));
    terminal.meta(press("AltRight", true));

    expect(terminal.meta(press("KeyB", true))).toBe(false);
  });

  it.each([
    ["com.apple.keylayout.US", true],
    ["com.apple.keylayout.ABC", true],
    ["com.apple.keylayout.LatinAmerican", false],
    ["com.apple.keylayout.USInternational-PC", false],
    [null, false],
  ])("counts %s as a US layout: %s", (layout, expected) => {
    expect(isUsLayout(layout)).toBe(expected);
  });

  it("reads the layout now and again when the window gets focus", async () => {
    ipc.keyboardLayout.mockResolvedValueOnce("com.apple.keylayout.US").mockResolvedValue("com.apple.keylayout.Spanish");
    const stop = followKeyboardLayout();
    await vi.waitFor(() => expect(useAppStore.getState().usLayout).toBe(true));

    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(useAppStore.getState().usLayout).toBe(false));

    stop();
    window.dispatchEvent(new Event("focus"));
    expect(ipc.keyboardLayout).toHaveBeenCalledTimes(2);
  });
});
