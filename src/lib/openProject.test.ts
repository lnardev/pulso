import { beforeEach, describe, expect, it } from "vitest";
import { useAppStore } from "../store/useAppStore";
import { openProject } from "./openProject";

const state = () => useAppStore.getState();

describe("openProject", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  it("adds the folder once, with a terminal in it", () => {
    openProject("/code/api");
    openProject("/code/api");

    expect(state().workspaces.map((workspace) => workspace.path)).toEqual(["/code/api"]);
    expect(state().tabs).toHaveLength(1);
    expect(state().activeWorkspaceId).toBe(state().workspaces[0].id);
  });
});
