import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { useGitStore } from "../../store/useGitStore";
import { ipc, resetTerminalMocks } from "../../test/terminalMocks";
import { InspectorRail } from "./InspectorRail";

vi.mock("../../lib/tauri", async () => (await import("../../test/terminalMocks")).ipc);

const changed = { path: "a.ts", oldPath: null, kind: "modified" as const, staged: null, unstaged: { added: 1, removed: 0 } };

describe("InspectorRail", () => {
  beforeEach(() => {
    resetTerminalMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useGitStore.setState(useGitStore.getInitialState());
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.setState({ rightCollapsed: true });
  });

  it.each([
    ["Files", "files"],
    ["Changes", "changes"],
    ["Pull request", "pr"],
    ["Tasks", "tasks"],
  ])("opens the panel on %s", async (name, view) => {
    render(<InspectorRail />);

    await userEvent.click(screen.getByRole("button", { name }));

    expect(useAppStore.getState()).toMatchObject({ rightCollapsed: false, inspectorView: view });
  });

  it("says how many files have changes", async () => {
    ipc.gitStatus.mockResolvedValue({ branch: "main", upstream: null, ahead: 0, behind: 0, prefix: "", files: [changed] });
    await useGitStore.getState().refresh("/code/api");
    render(<InspectorRail />);

    expect(screen.getByRole("button", { name: "Changes, 1 changed" })).toHaveTextContent("1");
  });

  it("opens the panel again where it was left", async () => {
    render(<InspectorRail />);

    await userEvent.click(screen.getByRole("button", { name: "Show right panel" }));

    expect(useAppStore.getState()).toMatchObject({ rightCollapsed: false, inspectorView: "files" });
  });
});
