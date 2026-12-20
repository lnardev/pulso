import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AboutSettings } from "./AboutSettings";

const ipc = vi.hoisted(() => ({ appVersion: vi.fn(), updateOpenPage: vi.fn() }));
vi.mock("../../../lib/tauri", () => ipc);

describe("About settings", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    ipc.appVersion.mockResolvedValue("0.3.1");
    ipc.updateOpenPage.mockResolvedValue(undefined);
  });

  it("says which version of Pulso is installed", async () => {
    render(<AboutSettings />);
    await act(async () => {});

    expect(screen.getByRole("group", { name: "Version" })).toHaveTextContent("v0.3.1");
  });

  it("opens the page of this release to see what is new", async () => {
    render(<AboutSettings />);
    await act(async () => {});

    await userEvent.click(screen.getByRole("button", { name: "What's new" }));

    expect(ipc.updateOpenPage).toHaveBeenCalledWith("0.3.1");
  });

  it("cannot open the page while the version is unknown", async () => {
    ipc.appVersion.mockRejectedValue(new Error("no version"));
    render(<AboutSettings />);
    await act(async () => {});

    expect(screen.getByRole("button", { name: "What's new" })).toBeDisabled();
  });
});
