import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HistoryView } from "./HistoryView";

const ipc = vi.hoisted(() => ({ gitLog: vi.fn(), gitCommitFiles: vi.fn() }));
vi.mock("../../../lib/tauri", () => ipc);

const HASH = "a".repeat(40);
const commits = [
  { hash: HASH, subject: "Fix the parser", author: "Ana", date: Date.now() / 1000 - 3 * 3600 },
  { hash: "b".repeat(40), subject: "Start", author: "Luis", date: Date.now() / 1000 - 5 * 86400 },
];
const files = [
  { path: "src/a.ts", oldPath: null, kind: "modified", stat: { added: 3, removed: 1 } },
  { path: "docs/new.md", oldPath: "docs/old.md", kind: "renamed", stat: { added: 0, removed: 0 } },
  { path: "logo.png", oldPath: null, kind: "added", stat: { added: null, removed: null } },
];

const onOpen = vi.fn();

describe("HistoryView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ipc.gitLog.mockResolvedValue(commits);
    ipc.gitCommitFiles.mockResolvedValue(files);
  });

  it("lists the commits with their author and how long ago", async () => {
    render(<HistoryView root="/code/api" onOpen={onOpen} />);

    expect(await screen.findByRole("button", { name: /Fix the parser.*Ana.*3 hours ago/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: /Start.*Luis.*5 days ago/ })).toBeInTheDocument();
    expect(ipc.gitLog).toHaveBeenCalledWith("/code/api", 100);
  });

  it("opens a commit to show its files, and closes it again", async () => {
    render(<HistoryView root="/code/api" onOpen={onOpen} />);
    const commit = await screen.findByRole("button", { name: /Fix the parser/ });

    await userEvent.click(commit);

    expect(commit).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByRole("button", { name: /a\.ts.*\+3.*-1/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /docs\/old\.md → new\.md/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /logo\.png/ })).not.toHaveTextContent("+");
    expect(ipc.gitCommitFiles).toHaveBeenCalledWith("/code/api", HASH);

    await userEvent.click(commit);
    expect(screen.queryByRole("button", { name: /a\.ts/ })).not.toBeInTheDocument();
  });

  it("opens the diff of a file of the commit", async () => {
    render(<HistoryView root="/code/api" onOpen={onOpen} />);
    await userEvent.click(await screen.findByRole("button", { name: /Fix the parser/ }));

    await userEvent.click(await screen.findByRole("button", { name: /a\.ts/ }));

    expect(onOpen).toHaveBeenCalledWith(HASH, "src/a.ts");
  });

  it("says when there are no commits, and when the log cannot be read", async () => {
    ipc.gitLog.mockResolvedValueOnce([]);
    const { unmount } = render(<HistoryView root="/code/api" onOpen={onOpen} />);
    expect(await screen.findByText("No commits yet")).toBeInTheDocument();
    unmount();

    ipc.gitLog.mockRejectedValueOnce("not a git repository");
    render(<HistoryView root="/code/api" onOpen={onOpen} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("not a git repository");
  });

  it("says when the files of a commit cannot be read", async () => {
    ipc.gitCommitFiles.mockRejectedValueOnce("bad object");
    render(<HistoryView root="/code/api" onOpen={onOpen} />);

    await userEvent.click(await screen.findByRole("button", { name: /Fix the parser/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent("bad object");
  });
});
