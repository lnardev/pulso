import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { UpdateCard } from "./UpdateCard";

const ipc = vi.hoisted(() => ({ updateCheck: vi.fn(), updateInstall: vi.fn(), updateOpenPage: vi.fn() }));
vi.mock("../../lib/tauri", () => ipc);

const card = () => screen.queryByRole("region", { name: "Update available" });
const button = (name: string) => screen.getByRole("button", { name });

/** Renders the card once the first look for a release has answered. */
async function show() {
  const view = render(<UpdateCard />);
  await act(async () => {});
  return view;
}

describe("update card", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    ipc.updateCheck.mockResolvedValue({ version: "0.4.0", installable: true });
    ipc.updateInstall.mockResolvedValue(undefined);
    ipc.updateOpenPage.mockResolvedValue(undefined);
  });
  afterEach(() => vi.useRealTimers());

  it("says which version is ready and what installing it closes", async () => {
    await show();

    expect(card()).toHaveTextContent("v0.4.0 is ready to install.");
    expect(card()).toHaveTextContent("closes its local terminals");
    expect(card()).toHaveTextContent("Remote ones keep running");
  });

  it.each([null, new Error("offline")])("shows nothing when there is nothing newer or no answer: %s", async (answer) => {
    if (answer) ipc.updateCheck.mockRejectedValue(answer);
    else ipc.updateCheck.mockResolvedValue(null);

    await show();

    expect(card()).toBeNull();
  });

  it("opens the page of the release", async () => {
    await show();

    await userEvent.click(button("What's new"));

    expect(ipc.updateOpenPage).toHaveBeenCalledWith("0.4.0");
  });

  it("installs once, waiting meanwhile", async () => {
    ipc.updateInstall.mockReturnValue(new Promise(() => {}));
    await show();

    await userEvent.click(button("Install & restart"));
    await userEvent.click(button("Installing…"));

    expect(ipc.updateInstall).toHaveBeenCalledTimes(1);
    expect(button("Installing…")).toBeDisabled();
  });

  it("stays, saying why, when installing fails", async () => {
    ipc.updateInstall.mockRejectedValue("cannot install the update: bad signature");
    await show();

    await userEvent.click(button("Install & restart"));

    expect(card()).toHaveTextContent("bad signature");
    expect(button("Install & restart")).toBeEnabled();
  });

  it("only sends to the download where it cannot install", async () => {
    ipc.updateCheck.mockResolvedValue({ version: "0.4.0", installable: false });
    await show();

    expect(screen.queryByRole("button", { name: "Install & restart" })).toBeNull();
    expect(card()).not.toHaveTextContent("terminals");
    await userEvent.click(button("Download"));

    expect(ipc.updateOpenPage).toHaveBeenCalledWith("0.4.0");
    expect(ipc.updateInstall).not.toHaveBeenCalled();
  });

  it("stays closed for that version, and comes back for the next", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = await show();
    await userEvent.click(button("Dismiss update"));
    view.unmount();

    await show();
    expect(card()).toBeNull();

    ipc.updateCheck.mockResolvedValue({ version: "0.5.0", installable: true });
    await act(() => vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000));

    expect(card()).toHaveTextContent("v0.5.0");
  });
});
