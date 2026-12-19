import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../store/useAppStore";
import { useArchiveShortcut } from "./useArchiveShortcut";

vi.mock("./platform", () => ({ isMacOs: true }));
vi.mock("./tauri", () => ({ confirmArchive: vi.fn(async () => true) }));

const press = (target: Element, change: KeyboardEventInit = {}): boolean =>
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", metaKey: true, shiftKey: true, bubbles: true, cancelable: true, ...change }));
const archived = () => useAppStore.getState().workspaces.map((workspace) => workspace.archived);
const add = (html: string): HTMLElement => {
  document.body.innerHTML = html;
  return document.querySelector("textarea, input") as HTMLElement;
};

describe("useArchiveShortcut", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.getState().addWorkspace("/code/api");
  });

  it("archives the project in front, before the terminal reads the keys", async () => {
    const terminal = add('<div class="xterm"><textarea></textarea></div>');
    const reached = vi.fn();
    terminal.addEventListener("keydown", reached);
    renderHook(useArchiveShortcut);

    const unprevented = press(terminal);
    await Promise.resolve();

    expect(archived()).toEqual([true]);
    expect([unprevented, reached.mock.calls.length]).toEqual([false, 0]);
  });

  it.each([
    ["without Shift", { shiftKey: false }],
    ["without Command", { metaKey: false }],
    ["with another key", { key: "a" }],
    ["while the key is held down", { repeat: true }],
  ])("does nothing %s", async (_how, change) => {
    renderHook(useArchiveShortcut);
    press(document.body, change);
    await Promise.resolve();
    expect(archived()).toEqual([false]);
  });

  it("leaves a text field its own editing keys", async () => {
    const field = add("<input />");
    renderHook(useArchiveShortcut);

    expect(press(field)).toBe(true);
    await Promise.resolve();

    expect(archived()).toEqual([false]);
  });

  it.each([
    ["a window is open", () => void (document.body.innerHTML = '<div role="dialog"></div>')],
    ["a menu is open", () => void (document.body.innerHTML = '<div role="menu"></div>')],
    ["projects are being selected", () => useAppStore.getState().toggleSelected("any")],
  ])("does nothing while %s", async (_when, arrange) => {
    arrange();
    renderHook(useArchiveShortcut);
    press(document.body);
    await Promise.resolve();
    expect(archived()).toEqual([false]);
  });

  it("stops listening when the app goes", async () => {
    const { unmount } = renderHook(useArchiveShortcut);
    unmount();
    press(document.body);
    await Promise.resolve();
    expect(archived()).toEqual([false]);
  });
});
