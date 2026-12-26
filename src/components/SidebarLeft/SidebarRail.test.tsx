import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { SidebarRail } from "./SidebarRail";

vi.mock("../../lib/tauri", async () => ({ ...(await import("../../test/terminalMocks")).ipc, projectFolders: vi.fn(async () => []) }));

const project = (id: string, extra: { pinned?: boolean; archived?: boolean; unread?: boolean } = {}) => ({ id, name: id, path: `/code/${id}`, archived: false, ...extra });
const names = () => screen.getAllByRole("listitem").map((item) => item.querySelector("button")?.getAttribute("aria-label"));

describe("SidebarRail", () => {
  beforeEach(() => {
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.setState({
      workspaces: [project("api"), project("gone", { archived: true }), project("web", { pinned: true, unread: true })],
      machines: [{ id: "m1", name: "server", destination: "me@server", port: null }],
      activeWorkspaceId: "api",
    });
  });

  it("lists the projects by their initial, pinned first, and then the machines", () => {
    render(<SidebarRail />);

    expect(names()).toEqual(["web", "api", "server"]);
    expect(screen.getByRole("button", { name: "api" })).toHaveTextContent("a");
    expect(screen.getByRole("button", { name: "api" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: "web" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("img", { name: "Unread" })).toBeInTheDocument();
  });

  it("goes to the project that is clicked", async () => {
    render(<SidebarRail />);

    await userEvent.click(screen.getByRole("button", { name: "web" }));

    expect(useAppStore.getState().activeWorkspaceId).toBe("web");
  });

  it("lists Home while it has terminals", () => {
    useAppStore.setState({ activeWorkspaceId: null });
    useAppStore.getState().addTab();
    render(<SidebarRail />);

    expect(names()).toEqual(["web", "api", "Home", "server"]);
  });

  it("opens the full panel, and asks for a project to add", async () => {
    useAppStore.setState({ leftCollapsed: true });
    render(<SidebarRail />);

    await userEvent.click(screen.getByRole("button", { name: "Show left panel" }));
    expect(useAppStore.getState().leftCollapsed).toBe(false);

    await userEvent.click(screen.getByRole("button", { name: "Add project" }));
    expect(useAppStore.getState().addingProject).toBe(true);
  });
});
