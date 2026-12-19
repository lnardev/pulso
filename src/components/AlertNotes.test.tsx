import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../store/useAppStore";
import { AlertNotes } from "./AlertNotes";

describe("AlertNotes", () => {
  beforeEach(() => {
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.getState().addTab();
    useAppStore.getState().addTab();
  });
  afterEach(() => void vi.useRealTimers());

  it("takes you to the terminal of the note clicked", async () => {
    const first = useAppStore.getState().tabs[0].id;
    useAppStore.getState().pushAlert(first, "api · claude needs you");
    render(<AlertNotes />);

    await userEvent.click(screen.getByRole("button", { name: "api · claude needs you" }));

    expect(useAppStore.getState().activeTabId).toBe(first);
    expect(screen.queryByRole("button", { name: "api · claude needs you" })).not.toBeInTheDocument();
  });

  it("drops the note of a terminal that was closed", () => {
    const first = useAppStore.getState().tabs[0].id;
    useAppStore.getState().pushAlert(first, "api · claude finished");
    render(<AlertNotes />);

    act(() => useAppStore.getState().closeTab(first));

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("keeps the last three, and drops each one after a while", () => {
    vi.useFakeTimers();
    render(<AlertNotes />);
    const tab = useAppStore.getState().tabs[0].id;
    act(() => ["one", "two", "three", "four"].forEach((text) => useAppStore.getState().pushAlert(tab, text)));
    expect(screen.queryByText("one")).not.toBeInTheDocument();
    expect(screen.getByText("four")).toBeInTheDocument();

    act(() => void vi.advanceTimersByTime(8_000));

    expect(screen.queryByText("four")).not.toBeInTheDocument();
  });
});
