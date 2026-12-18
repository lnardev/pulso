import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ExactStatus } from "./ExactStatus";

const ipc = vi.hoisted(() => ({
  hooksInstalled: vi.fn(async () => false),
  hooksInstall: vi.fn(async () => {}),
  hooksUninstall: vi.fn(async () => {}),
}));
vi.mock("../../lib/tauri", () => ipc);

describe("ExactStatus", () => {
  beforeEach(() => vi.clearAllMocks());

  it("changes nothing until the button is pressed, then adds the hooks", async () => {
    render(<ExactStatus />);
    const activate = await screen.findByRole("button", { name: "Activar estado exacto" });
    expect(ipc.hooksInstall).not.toHaveBeenCalled();

    await userEvent.click(activate);

    expect(ipc.hooksInstall).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Desactivar" })).toBeInTheDocument();
  });

  it("removes the hooks when they are already there", async () => {
    ipc.hooksInstalled.mockResolvedValueOnce(true);
    render(<ExactStatus />);

    await userEvent.click(await screen.findByRole("button", { name: "Desactivar" }));

    expect(ipc.hooksUninstall).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Activar estado exacto" })).toBeInTheDocument();
  });

  it("shows why the settings could not be changed and keeps the previous state", async () => {
    ipc.hooksInstall.mockRejectedValueOnce("settings.json is not valid Claude Code settings");
    render(<ExactStatus />);

    await userEvent.click(await screen.findByRole("button", { name: "Activar estado exacto" }));

    expect(screen.getByRole("alert")).toHaveTextContent("is not valid");
    expect(screen.getByRole("button", { name: "Activar estado exacto" })).toBeEnabled();
  });

  it("offers no change when the settings cannot be read", async () => {
    ipc.hooksInstalled.mockRejectedValueOnce("cannot read settings.json");
    render(<ExactStatus />);

    expect(await screen.findByRole("alert")).toHaveTextContent("cannot read");
    expect(screen.getByRole("button", { name: "Activar estado exacto" })).toBeDisabled();
  });
});
