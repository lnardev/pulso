import { describe, expect, it } from "vitest";
import type { Workspace } from "./tauri";
import { inSidebarOrder, isNested } from "./workspaceOrder";

const project = (id: string, more: Partial<Workspace> = {}): Workspace => ({ id, name: id, path: `/code/${id}`, archived: false, ...more });
const listed = (workspaces: Workspace[]): string[] =>
  inSidebarOrder(workspaces).map((workspace) => (isNested(workspace, workspaces) ? `>${workspace.id}` : workspace.id));

describe("sidebar order", () => {
  it("lists a worktree under its project", () => {
    const workspaces = [project("api"), project("web"), project("fix", { worktreeOf: "api" }), project("more", { worktreeOf: "api" })];

    expect(listed(workspaces)).toEqual(["api", ">fix", ">more", "web"]);
  });

  it("lists the pinned ones first, each with its worktrees", () => {
    const workspaces = [project("api"), project("web", { pinned: true }), project("fix", { worktreeOf: "web", pinned: true })];

    expect(listed(workspaces)).toEqual(["web", ">fix", "api"]);
  });

  it.each([
    ["the project is archived", { archived: true }, {}],
    ["the project is pinned apart", { pinned: true }, {}],
    ["the worktree is pinned apart", {}, { pinned: true }],
  ])("keeps a worktree on the first level when %s", (_case, parent, child) => {
    const workspaces = [project("api", parent), project("fix", { worktreeOf: "api", ...child })];

    expect(listed(workspaces)).toContain("fix");
  });

  it("never loses a worktree whose project was closed, or one hanging from a worktree", () => {
    const workspaces = [project("fix", { worktreeOf: "gone" }), project("api"), project("a", { worktreeOf: "api" }), project("b", { worktreeOf: "a" })];

    expect(listed(workspaces)).toEqual(["fix", "api", ">a", "b"]);
  });
});
