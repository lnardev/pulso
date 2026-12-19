import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { SettingsDialog } from "./SettingsDialog";

vi.mock("../../lib/tauri", () => ({ hooksInstalled: async () => false }));
const sounds = vi.hoisted(() => ({ playSound: vi.fn() }));
vi.mock("../../lib/sounds", () => sounds);

const onClose = vi.fn();
const appearance = () => useAppStore.getState().appearance;
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => userEvent.click(button(name));

describe("SettingsDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    render(<SettingsDialog onClose={onClose} />);
  });

  it("opens on Look and changes to General", async () => {
    expect(screen.getByRole("tab", { name: "Look" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("combobox", { name: "Editor" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: "General" }));

    expect(screen.getByRole("combobox", { name: "Editor" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Shell" })).toBeInTheDocument();
  });

  it("chooses the appearance", async () => {
    await click("System");

    expect(appearance().mode).toBe("system");
    expect(button("System")).toHaveAttribute("aria-pressed", "true");
    expect(button("Dark")).toHaveAttribute("aria-pressed", "false");
  });

  it("shows the theme that is picked: a dark one in dark, Paper in light", async () => {
    await click("Paper");
    expect(appearance().mode).toBe("light");

    await click("Ink");
    expect(appearance()).toMatchObject({ mode: "dark", darkTheme: "ink" });
    expect(button("Ink")).toHaveAttribute("aria-pressed", "true");
    expect(button("Graphite")).toHaveAttribute("aria-pressed", "false");
  });

  it("keeps following the system when a dark theme is picked for it", async () => {
    await click("System");
    await click("Moss");
    expect(appearance()).toMatchObject({ mode: "system", darkTheme: "moss" });
  });

  it("chooses the highlight theme, with a sample of code to judge it by", async () => {
    const select = screen.getByRole("combobox", { name: "Highlight theme" });
    expect(within(select).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "GitHub", "Catppuccin", "Dracula", "Tokyo Night", "One", "Nord", "Gruvbox", "Solarized",
    ]);
    expect(screen.getByRole("dialog")).toHaveTextContent("export function formatPrice");

    await userEvent.selectOptions(select, "Tokyo Night");

    expect(appearance().syntaxTheme).toBe("tokyo-night");
  });

  it("steps the zoom up to its limit and resets it", async () => {
    await click("Increase zoom");
    expect(appearance().zoom).toBe(110);
    expect(screen.getByRole("group", { name: "Zoom" })).toHaveTextContent("110%");

    await click("Reset zoom");
    expect(appearance().zoom).toBe(100);

    useAppStore.getState().setAppearance({ zoom: 200 });
    expect(await screen.findByText("200%")).toBeInTheDocument();
    expect(button("Increase zoom")).toBeDisabled();
  });

  it("changes the terminal's size, weight and line height", async () => {
    await click("Increase font size");
    await click("Increase font weight");
    await click("Increase line height");

    expect(appearance()).toMatchObject({ fontSize: 14, fontWeight: 500, lineHeight: 110 });
    expect(within(screen.getByRole("group", { name: "Terminal font weight" })).getByText("500")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("Bold text is 700.");
  });

  it("takes the font once it is written, not on every key", async () => {
    const field = screen.getByRole("textbox", { name: "Terminal font" });

    await userEvent.type(field, "Maple Mono");
    expect(appearance().fontFamily).toBe("");

    await userEvent.keyboard("{Enter}");
    expect(appearance().fontFamily).toBe("Maple Mono");
  });

  it("keeps a font still being written when the window is closed from outside", async () => {
    // The window has to really go away, as it does in the app.
    onClose.mockImplementationOnce(() => cleanup());
    await userEvent.type(screen.getByRole("textbox", { name: "Terminal font" }), "Hack");

    await userEvent.click(screen.getByRole("dialog").parentElement as HTMLElement);

    expect(onClose).toHaveBeenCalled();
    expect(appearance().fontFamily).toBe("Hack");
  });

  const section = (name: string) => userEvent.click(screen.getByRole("tab", { name }));

  it("turns sounds off, and plays each one on request", async () => {
    await section("Alerts");
    const toggle = screen.getByRole("switch", { name: "Play sounds" });
    expect(toggle).toHaveAttribute("aria-checked", "true");

    await userEvent.click(toggle);
    await click("Play the needs-you sound");
    await click("Play the finished sound");

    expect(useAppStore.getState().preferences.playSounds).toBe(false);
    expect(sounds.playSound.mock.calls).toEqual([["needs"], ["done"]]);
  });

  it("offers no keyboard section where there is no Option key", () => {
    expect(screen.queryByRole("tab", { name: "Keyboard" })).not.toBeInTheDocument();
  });

  it("chooses on a Mac what the Option key does", async () => {
    cleanup();
    const agent = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Macintosh; Intel Mac OS X)");
    render(<SettingsDialog onClose={onClose} />);
    await section("Keyboard");
    expect(screen.getByRole("radio", { name: "Automatic (Alt on US keyboards)" })).toBeChecked();

    await userEvent.click(screen.getByRole("radio", { name: "Left Option is Alt" }));

    expect(useAppStore.getState().preferences.optionKey).toBe("left");
    expect(screen.getAllByRole("radio")).toHaveLength(5);
    agent.mockRestore();
  });

  it("closes with its button and with Escape", async () => {
    await click("Close");
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
