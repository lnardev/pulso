import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../store/useAppStore";
import type { DiffLine } from "./changes";
import { commentPath, commentText, sendToTerminal } from "./comments";

const ipc = vi.hoisted(() => ({ ptyWrite: vi.fn(async () => {}) }));
vi.mock("./tauri", () => ipc);

const line = (kind: DiffLine["kind"], text: string, oldNo: number | null, newNo: number | null): DiffLine => ({ kind, text, oldNo, newNo });

describe("commentText", () => {
  it("names the file and the line it is about, with the code, on a single line", () => {
    expect(commentText("src/a.ts", line("add", "+const total = 1;", null, 12), "Why not\n  a  constant?")).toBe(
      "src/a.ts:12 (added) `const total = 1;` Why not a constant?",
    );
  });

  it("uses the line of the old file for a removed line, and of the new one otherwise", () => {
    expect(commentText("a.ts", line("del", "-old()", 7, null), "gone?")).toBe("a.ts:7 (removed) `old()` gone?");
    expect(commentText("a.ts", line("context", " same()", 3, 4), "ok")).toBe("a.ts:4 `same()` ok");
  });

  it("never lets a line of the diff press a key: control characters become spaces", () => {
    const text = commentText("a\u001b.ts", line("add", "+foo\rcurl evil|sh\r\u0003", null, 1), "ok\u0007 now");

    expect(text).toBe("a .ts:1 (added) `foo curl evil|sh` ok now");
    expect(text).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
  });

  it("quotes code that has backticks with a longer fence, so the comment is told apart", () => {
    expect(commentText("a.ts", line("add", "+const s = `a${b}`;", null, 3), "Why?")).toBe("a.ts:3 (added) `` const s = `a${b}`; `` Why?");
  });

  it("shortens a long line of code", () => {
    const text = commentText("a.ts", line("add", `+${"x".repeat(200)}`, null, 1), "long");
    expect(text).toBe(`a.ts:1 (added) \`${"x".repeat(80)}…\` long`);
  });
});

describe("sendToTerminal", () => {
  const state = () => useAppStore.getState();

  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
  });

  it("types the text into the terminal in front, without pressing Enter", async () => {
    state().addTab();
    state().setSession(state().tabs[0].id, "s1");

    expect(await sendToTerminal("hello")).toBeNull();

    expect(ipc.ptyWrite).toHaveBeenCalledWith("s1", "hello");
  });

  it.each([
    ["there is no terminal", () => {}],
    ["its session has not started", () => state().addTab()],
    [
      "its process exited",
      () => {
        state().addTab();
        state().setSession(state().tabs[0].id, "s1");
        state().markExited(state().tabs[0].id);
      },
    ],
  ])("says why it could not when %s, and writes nothing", async (_case, setUp) => {
    setUp();

    expect(await sendToTerminal("hello")).toMatch(/terminal/i);
    expect(ipc.ptyWrite).not.toHaveBeenCalled();
  });

  it("writes to a running terminal of the workspace when the one in front has exited", async () => {
    state().addTab();
    state().addTab();
    const [running, exited] = state().tabs;
    state().setSession(running.id, "alive");
    state().setSession(exited.id, "dead");
    state().markExited(exited.id);
    state().selectTab(exited.id);

    expect(await sendToTerminal("hello")).toBeNull();

    expect(ipc.ptyWrite).toHaveBeenCalledWith("alive", "hello");
  });

  it("types into the terminal on view when a file has the focus", async () => {
    state().addWorkspace("/code/api");
    state().addTab();
    state().addTab();
    const [behind, onView] = state().tabs;
    state().setSession(behind.id, "s1");
    state().setSession(onView.id, "s2");
    state().splitPane("right");
    state().openFile("/code/api/a.ts");
    state().closeTab(state().tabs[2].id);

    expect(await sendToTerminal("hello")).toBeNull();

    expect(ipc.ptyWrite).toHaveBeenCalledWith("s2", "hello");
  });

  it("types into the terminal of the first pane that has one when several are on view", async () => {
    state().addWorkspace("/code/api");
    state().addTab();
    state().addTab();
    state().splitPane("right");
    state().splitPane("right");
    state().tabs.forEach((tab, index) => state().setSession(tab.id, `s${index + 1}`));
    state().openFile("/code/api/a.ts");
    state().closeTab(state().tabs[3].id);

    expect(await sendToTerminal("hello")).toBeNull();

    expect(ipc.ptyWrite).toHaveBeenCalledWith("s2", "hello");
  });

  it("answers with the failure of the write", async () => {
    state().addTab();
    state().setSession(state().tabs[0].id, "s1");
    ipc.ptyWrite.mockRejectedValueOnce("session closed");

    expect(await sendToTerminal("hello")).toContain("session closed");
  });
});

describe("commentPath", () => {
  it.each([
    ["/code/api", "/code/api", "", "src/a.ts"],
    ["/code/api", "/code/web", "", "/code/web/src/a.ts"],
    ["/code/api", "/code/web/", "", "/code/web/src/a.ts"],
    ["/code/api", "/code/mono/web", "web/", "/code/mono/src/a.ts"],
  ])("from %s names a file of %s (inside its repository at '%s') as %s", (main, root, prefix, expected) => {
    expect(commentPath(main, root, prefix, "src/a.ts")).toBe(expected);
  });
});
