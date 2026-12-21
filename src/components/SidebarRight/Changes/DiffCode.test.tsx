import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { parseDiff } from "../../../lib/changes";
import { useAppStore } from "../../../store/useAppStore";
import { DiffCode } from "./DiffCode";

const LINES = parseDiff("@@ -1 +1 @@\n-const a = 1;\n+const a = 2;\n");
const row = (kind: string) => document.querySelector(`[data-line="${kind}"]`);
const code = () => document.querySelector("pre") as HTMLPreElement;

describe("DiffCode", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  it("puts the marker of a line in a column of its own", () => {
    render(<DiffCode lines={LINES} path="a.ts" />);

    const marker = row("add")?.firstElementChild;
    expect(marker).toHaveTextContent("+");
    expect(marker).toHaveAttribute("aria-hidden", "true");
    expect(marker).toHaveClass("select-none", "mr-3");
  });

  it("colours the code with the highlight theme and keeps each line's text", async () => {
    render(<DiffCode lines={LINES} path="a.ts" />);
    expect(row("add")).toHaveTextContent("+const a = 2;");

    await waitFor(() => expect(code().style.background).not.toBe(""));

    expect(row("add")?.textContent).toBe("+const a = 2;");
    expect(row("del")?.textContent).toBe("-const a = 1;");
    expect(row("add")?.querySelectorAll("span[style]").length).toBeGreaterThan(2);
  });

  it("changes colours with the highlight theme", async () => {
    render(<DiffCode lines={LINES} path="a.ts" />);
    await waitFor(() => expect(code().style.background).not.toBe(""));
    const before = code().style.background;

    act(() => useAppStore.getState().setAppearance({ syntaxTheme: "dracula" }));

    await waitFor(() => expect(code().style.background).not.toBe(before));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
