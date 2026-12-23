import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { SettingsDialog } from "./SettingsDialog";

const ipc = vi.hoisted(() => ({ hooksInstalled: async () => false, systemFonts: vi.fn(), integrationStatus: async () => ({ state: "connected" }), openInstallPage: vi.fn(), appVersion: vi.fn(), updateOpenPage: vi.fn() }));
vi.mock("../../lib/tauri", () => ipc);
const sounds = vi.hoisted(() => ({ playSound: vi.fn() }));
vi.mock("../../lib/sounds", () => sounds);

const onClose = vi.fn();
const appearance = () => useAppStore.getState().appearance;
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => userEvent.click(button(name));

describe("SettingsDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ipc.systemFonts.mockResolvedValue({ all: ["Cascadia Code", "Inter", "Menlo"], mono: ["Cascadia Code", "Menlo"] });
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

  it("has a section that tells the version and what is new", async () => {
    ipc.appVersion.mockResolvedValue("0.3.1");
    await userEvent.click(screen.getByRole("tab", { name: "About" }));
    await act(async () => {});

    expect(screen.getByRole("group", { name: "Version" })).toHaveTextContent("v0.3.1");
    expect(button("What's new")).toBeEnabled();
  });

  it("has a section for the connected services", async () => {
    await userEvent.click(screen.getByRole("tab", { name: "Integrations" }));
    expect(screen.getByRole("region", { name: "Review providers" })).toHaveTextContent("GitHub");
  });

  const options = (select: HTMLElement) => within(select).getAllByRole("option").map((option) => option.textContent);
  const fontSelect = (name: string) => screen.getByRole("combobox", { name });

  it("offers the themes as cards and applies the one picked", async () => {
    const cards = within(screen.getByRole("region", { name: "Theme" })).getAllByRole("button");
    expect(cards.map((card) => card.textContent)).toEqual(["System", "Light", "Dark", "Zinc", "Midnight", "Claude", "Ghostty", "Nikus", "Pure black"]);
    expect(button("Dark")).toHaveAttribute("aria-pressed", "true");

    await click("Nikus");

    expect(appearance().theme).toBe("nikus");
    expect(button("Nikus")).toHaveAttribute("aria-pressed", "true");
    expect(button("Dark")).toHaveAttribute("aria-pressed", "false");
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

  it("changes the sizes, the terminal's weight and its line height", async () => {
    for (const name of ["interface size", "content size", "files and changes size", "file tree size", "terminal size", "font weight", "line height"]) await click(`Increase ${name}`);

    expect(appearance()).toMatchObject({ uiSize: 15, contentSize: 15, codeSize: 13, treeSize: 16, fontSize: 14, fontWeight: 500, lineHeight: 110 });
    expect(within(screen.getByRole("group", { name: "Terminal font weight" })).getByText("500")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("Bold text is 700.");
  });

  it("weighs the interface text apart from the terminal's weight", async () => {
    await click("Increase interface weight");

    expect(appearance()).toMatchObject({ uiWeight: 400, fontWeight: 400 });
    expect(within(screen.getByRole("group", { name: "Interface weight" })).getByText("400")).toBeInTheDocument();
  });

  it("sets how bright the interface text is, without touching the terminal", async () => {
    await click("Increase text brightness");

    expect(appearance()).toMatchObject({ uiBrightness: 90, fontWeight: 400 });
    expect(within(screen.getByRole("group", { name: "Text brightness" })).getByText("90%")).toBeInTheDocument();
  });

  it("offers the fonts of this computer, the monospaced ones first for code", async () => {
    await waitFor(() => expect(options(fontSelect("Code font"))).toEqual(["System default", "Cascadia Code", "Menlo", "Inter"]));
    expect(options(fontSelect("Interface font"))).toEqual(["System default", "Cascadia Code", "Inter", "Menlo"]);

    await userEvent.selectOptions(fontSelect("Code font"), "Cascadia Code");
    await userEvent.selectOptions(fontSelect("Interface font"), "Inter");

    expect(appearance()).toMatchObject({ fontFamily: "Cascadia Code", uiFont: "Inter" });
  });

  it("keeps a saved font that is not installed", async () => {
    act(() => useAppStore.getState().setAppearance({ fontFamily: "Gone Mono" }));

    await waitFor(() => expect(options(fontSelect("Code font"))).toContain("Cascadia Code"));
    expect(fontSelect("Code font")).toHaveDisplayValue("Gone Mono");
  });

  it("says so when the fonts cannot be listed", async () => {
    cleanup();
    ipc.systemFonts.mockRejectedValueOnce("fc-list: not found");
    render(<SettingsDialog onClose={onClose} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("fc-list: not found");
    expect(options(fontSelect("Code font"))).toEqual(["System default"]);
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
