import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { Footer } from "./Footer";

vi.mock("../../lib/tauri", () => ({ hooksInstalled: async () => false }));

describe("Footer", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  it("counts only the sessions still running", () => {
    useAppStore.getState().addTab();
    useAppStore.getState().addTab();
    useAppStore.getState().markExited(useAppStore.getState().tabs[0].id);
    render(<Footer />);
    expect(screen.getByRole("contentinfo")).toHaveTextContent("1 running");
  });

  it("saves the editor and shell chosen in settings", async () => {
    const user = userEvent.setup();
    render(<Footer />);
    await user.click(screen.getByRole("button", { name: "Settings" }));

    await user.selectOptions(screen.getByRole("combobox", { name: "Editor" }), "Zed");
    await user.type(screen.getByRole("textbox", { name: "Shell" }), "  /bin/bash {Enter}");

    expect(useAppStore.getState()).toMatchObject({ ide: "zed", shell: "/bin/bash" });
  });

  it("goes back to the default shell when the field is cleared, and closes on Escape", async () => {
    useAppStore.setState({ shell: "/bin/bash" });
    const user = userEvent.setup();
    render(<Footer />);
    await user.click(screen.getByRole("button", { name: "Settings" }));

    await user.clear(screen.getByRole("textbox", { name: "Shell" }));
    await user.tab();
    await user.keyboard("{Escape}");

    expect(useAppStore.getState().shell).toBeNull();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
