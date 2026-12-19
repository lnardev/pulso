import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { ArchivedList } from "./ArchivedList";

describe("ArchivedList", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  it("says when nothing is archived", () => {
    render(<ArchivedList onClose={() => {}} />);
    expect(screen.getByRole("dialog", { name: "Archived workspaces" })).toHaveTextContent("No archived workspaces");
  });

  it("lists archived workspaces and restores one", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().archiveWorkspace(useAppStore.getState().workspaces[0].id);
    const user = userEvent.setup();
    render(<ArchivedList onClose={() => {}} />);

    await user.click(screen.getByRole("button", { name: "Restore api" }));

    expect(useAppStore.getState().workspaces[0].archived).toBe(false);
    expect(useAppStore.getState().activeWorkspaceId).toBe(useAppStore.getState().workspaces[0].id);
  });
});
