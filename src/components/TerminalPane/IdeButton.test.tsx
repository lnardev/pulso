import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { IdeButton } from "./IdeButton";

const { openInIde } = vi.hoisted(() => ({ openInIde: vi.fn(async () => {}) }));
vi.mock("../../lib/tauri", () => ({ openInIde }));

describe("IdeButton", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
  });

  it.each([
    [null, "Open in VS Code", "code"],
    ["cursor", "Open in Cursor", "cursor"],
    ["something-else", "Open in VS Code", "code"],
  ])("with the preference %s opens the folder using the matching editor", async (ide, label, command) => {
    useAppStore.setState({ ide });
    render(<IdeButton folder="/code/api" />);
    await userEvent.click(screen.getByRole("button", { name: label }));
    expect(openInIde).toHaveBeenCalledWith("/code/api", command);
  });

  const chooser = () => screen.getByRole("combobox", { name: "Open files in" });
  const inPulso = () => useAppStore.getState().preferences.filesInPulso;

  it("opens files in Pulso until an editor is picked, which it remembers", async () => {
    render(<IdeButton folder="/code/api" />);
    expect([...chooser().querySelectorAll("option")].map((option) => option.textContent)).toEqual(["Pulso", "VS Code", "Cursor", "Zed"]);
    expect(chooser()).toHaveDisplayValue("Pulso");

    await userEvent.selectOptions(chooser(), "Zed");

    expect(chooser()).toHaveDisplayValue("Zed");
    expect([useAppStore.getState().ide, inPulso()]).toEqual(["zed", false]);
    expect(openInIde).not.toHaveBeenCalled();
  });

  it("keeps the last editor for the folder button after going back to Pulso", async () => {
    useAppStore.setState({ ide: "cursor" });
    useAppStore.getState().setPreferences({ filesInPulso: false });
    render(<IdeButton folder="/code/api" />);

    await userEvent.selectOptions(chooser(), "Pulso");

    expect([useAppStore.getState().ide, inPulso()]).toEqual(["cursor", true]);
    await userEvent.click(screen.getByRole("button", { name: "Open in Cursor" }));
    expect(openInIde).toHaveBeenCalledWith("/code/api", "cursor");
  });

  it("says why the editor did not open", async () => {
    openInIde.mockRejectedValueOnce("code is not installed or not on your PATH");
    render(<IdeButton folder="/code/api" />);
    await userEvent.click(screen.getByRole("button", { name: "Open in VS Code" }));
    expect(screen.getByRole("alert")).toHaveTextContent("code is not installed");
  });
});
