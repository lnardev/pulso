import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { ArchivedList } from "./ArchivedList";

describe("ArchivedList", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  it("is absent when nothing is archived", () => {
    const { container } = render(<ArchivedList />);
    expect(container).toBeEmptyDOMElement();
  });

  it("lists archived workspaces and restores one", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    useAppStore.getState().archiveWorkspace(useAppStore.getState().workspaces[0].id);
    const user = userEvent.setup();
    render(<ArchivedList />);

    await user.click(screen.getByRole("button", { name: "Archived (1)" }));
    await user.click(screen.getByRole("button", { name: "Restore api" }));

    expect(useAppStore.getState().workspaces[0].archived).toBe(false);
    expect(useAppStore.getState().activeWorkspaceId).toBe(useAppStore.getState().workspaces[0].id);
  });
});
