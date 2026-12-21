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

  it("puts the line numbers and the marker in columns of their own", () => {
    render(<DiffCode lines={LINES} path="a.ts" />);

    const [oldNo, newNo, marker] = Array.from(row("add")?.children ?? []);
    expect(oldNo).toBeEmptyDOMElement();
    expect(newNo).toHaveTextContent("1");
    expect(marker).toHaveTextContent("+");
    for (const column of [oldNo, newNo, marker]) expect(column).toHaveClass("select-none");
    expect(row("del")?.children[0]).toHaveTextContent("1");
  });

  it("deepens the colour of what changed inside a line", () => {
    render(<DiffCode lines={LINES} path="a.ts" />);

    const [added, removed] = [row("add"), row("del")].map((line) => Array.from(line?.querySelectorAll("span span") ?? []).filter((span) => span.className.includes("66")));
    expect(added.map((span) => span.textContent)).toEqual(["2"]);
    expect(removed.map((span) => span.textContent)).toEqual(["1"]);
  });

  it("colours the code with the highlight theme and keeps each line's text", async () => {
    render(<DiffCode lines={LINES} path="a.ts" />);
    expect(row("add")).toHaveTextContent("const a = 2;");

    await waitFor(() => expect(code().style.background).not.toBe(""));

    expect(row("add")?.textContent).toBe("1+const a = 2;");
    expect(row("del")?.textContent).toBe("1-const a = 1;");
    expect(row("add")?.querySelectorAll("span[style]").length).toBeGreaterThan(2);
  });

  it("sets a hunk header apart with a band of its own", () => {
    render(<DiffCode lines={LINES} path="a.ts" />);

    expect(row("hunk")).toHaveTextContent("@@ -1 +1 @@");
    expect(row("hunk")?.className).toContain("bg-[#388bfd1a]");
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
