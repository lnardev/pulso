import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { App } from "./App";
import { useAppStore } from "./store/useAppStore";

const region = (name: string) => screen.queryByRole("region", { name });

describe("App layout", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  it("renders the three panels", () => {
    render(<App />);
    expect(region("Workspaces")).toBeVisible();
    expect(region("Terminal")).toBeVisible();
    expect(region("Inspector")).toBeVisible();
  });

  it("keeps the terminal and both restore buttons when both side panels are collapsed", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Hide left panel" }));
    await user.click(screen.getByRole("button", { name: "Hide right panel" }));

    expect(region("Workspaces")).not.toBeInTheDocument();
    expect(region("Inspector")).not.toBeInTheDocument();
    expect(region("Terminal")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Show left panel" }));
    await user.click(screen.getByRole("button", { name: "Show right panel" }));

    expect(region("Workspaces")).toBeVisible();
    expect(region("Inspector")).toBeVisible();
  });
});
