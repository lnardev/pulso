import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { PaneArea } from "./PaneArea";

vi.mock("./XtermView", () => ({ XtermView: () => null }));

describe("the empty pane area", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  it("shows the mark of Pulso, only as decoration, over the way to a new terminal", () => {
    const { container } = render(<PaneArea />);

    expect(container.querySelector("[data-watermark]")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("button", { name: "New terminal" })).toBeInTheDocument();
  });

  it("takes the mark away once something is open", () => {
    useAppStore.getState().addTab();

    const { container } = render(<PaneArea />);

    expect(container.querySelector("[data-watermark]")).not.toBeInTheDocument();
  });
});
