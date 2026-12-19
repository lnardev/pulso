import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Connection, Provider } from "../../lib/tauri";
import { IntegrationSettings } from "./Settings/IntegrationSettings";

const ipc = vi.hoisted(() => ({ integrationStatus: vi.fn(), openInstallPage: vi.fn() }));
vi.mock("../../lib/tauri", () => ipc);

const connected: Connection = { state: "connected" };
const answers = (github: Connection, gitlab: Connection) =>
  ipc.integrationStatus.mockImplementation(async (provider: Provider) => ({ github, gitlab })[provider]);
const row = (name: string) => screen.getByRole("group", { name });
const header = (name: string) => within(row(name)).getByRole("button", { name: new RegExp(`^${name}`) });
const press = (name: string, button: string) => userEvent.click(within(row(name)).getByRole("button", { name: button }));

async function open(): Promise<void> {
  await act(async () => {
    render(<IntegrationSettings />);
  });
}

describe("IntegrationSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ipc.openInstallPage.mockResolvedValue(undefined);
    answers(connected, { state: "notInstalled" });
  });

  it("says how each service stands", async () => {
    await open();
    expect(header("GitHub")).toHaveTextContent("Connected");
    expect(header("GitLab")).toHaveTextContent("Not installed");
  });

  it("says it is checking until the tool answers", async () => {
    ipc.integrationStatus.mockReturnValue(new Promise(() => {}));
    await open();
    expect(header("GitHub")).toHaveTextContent("Checking…");
  });

  it("explains a service while its row is open, with nothing to fix when connected", async () => {
    await open();
    expect(header("GitHub")).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(header("GitHub"));
    expect(header("GitHub")).toHaveAttribute("aria-expanded", "true");
    expect(row("GitHub")).toHaveTextContent("Pull requests through the gh command.");
    expect(within(row("GitHub")).queryByRole("button", { name: "Re-check" })).not.toBeInTheDocument();

    await userEvent.click(header("GitHub"));
    expect(row("GitHub")).not.toHaveTextContent("Pull requests through");
  });

  it("offers to install a missing tool, and to check again", async () => {
    await open();
    await userEvent.click(header("GitLab"));
    expect(row("GitLab")).toHaveTextContent("Merge requests through the glab command.");

    await press("GitLab", "Install GitLab CLI");
    expect(ipc.openInstallPage).toHaveBeenCalledWith("gitlab");

    answers(connected, connected);
    await press("GitLab", "Re-check");
    expect(header("GitLab")).toHaveTextContent("Connected");
  });

  it("shows what the tool said and how to sign in when it is not connected", async () => {
    answers({ state: "notConnected", reason: "You are not logged into any GitHub hosts." }, connected);
    await open();
    await userEvent.click(header("GitHub"));

    expect(header("GitHub")).toHaveTextContent("Not connected");
    expect(row("GitHub")).toHaveTextContent("You are not logged into any GitHub hosts.");
    expect(row("GitHub")).toHaveTextContent("gh auth login");
  });

  it("says so when the check or the install page fails", async () => {
    ipc.integrationStatus.mockImplementation(async (provider: Provider) => {
      if (provider === "github") throw "the check broke";
      return { state: "notInstalled" };
    });
    ipc.openInstallPage.mockRejectedValue("no browser");
    await open();

    await userEvent.click(header("GitHub"));
    expect(row("GitHub")).toHaveTextContent("the check broke");

    await userEvent.click(header("GitLab"));
    await press("GitLab", "Install GitLab CLI");
    expect(within(row("GitLab")).getByRole("alert")).toHaveTextContent("no browser");
  });
});
