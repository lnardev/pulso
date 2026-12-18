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

  it("remembers the editor picked from the selector", async () => {
    render(<IdeButton folder="/code/api" />);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Preferred editor" }), "Zed");
    expect(useAppStore.getState().ide).toBe("zed");
  });

  it("says why the editor did not open", async () => {
    openInIde.mockRejectedValueOnce("code is not installed or not on your PATH");
    render(<IdeButton folder="/code/api" />);
    await userEvent.click(screen.getByRole("button", { name: "Open in VS Code" }));
    expect(screen.getByRole("alert")).toHaveTextContent("code is not installed");
  });
});
