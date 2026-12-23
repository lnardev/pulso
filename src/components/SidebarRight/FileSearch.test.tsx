import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { FileSearch } from "./FileSearch";

const ipc = vi.hoisted(() => ({
  fsSearchFiles: vi.fn(),
  openInIde: vi.fn(async () => {}),
}));
vi.mock("../../lib/tauri", () => ipc);

const show = (folders?: string[]) =>
  render(
    <FileSearch root="/code/api" folders={folders}>
      <p>the tree</p>
    </FileSearch>,
  );
const box = () => screen.getByRole("searchbox", { name: "Search files" });

describe("FileSearch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    ipc.fsSearchFiles.mockResolvedValue(["src/main.rs"]);
  });

  it("replaces the tree with the matches while typing and returns to it on Escape", async () => {
    show();
    await userEvent.type(box(), "main");

    expect(await screen.findByRole("button", { name: "src/main.rs" })).toBeInTheDocument();
    expect(ipc.fsSearchFiles).toHaveBeenLastCalledWith("/code/api", "main");
    expect(screen.getByText("the tree")).not.toBeVisible();

    await userEvent.keyboard("{Escape}");
    expect(box()).toHaveValue("");
    expect(screen.getByText("the tree")).toBeVisible();
    expect(screen.queryByRole("button", { name: "src/main.rs" })).not.toBeInTheDocument();
  });

  it("opens a match in a tab by its full path", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    show();
    await userEvent.type(box(), "main");
    await userEvent.click(await screen.findByRole("button", { name: "src/main.rs" }));
    expect(useAppStore.getState().shownFile).toBe("/code/api/src/main.rs");
  });

  it("opens a match in the chosen editor instead", async () => {
    useAppStore.getState().setPreferences({ filesInPulso: false });
    show();
    await userEvent.type(box(), "main");
    await userEvent.click(await screen.findByRole("button", { name: "src/main.rs" }));
    expect(ipc.openInIde).toHaveBeenCalledWith("/code/api/src/main.rs", "code");
  });

  it.each([
    ["nothing matches", () => ipc.fsSearchFiles.mockResolvedValue([]), "No matches"],
    ["the search fails", () => ipc.fsSearchFiles.mockRejectedValue("cannot read /code/api"), "cannot read"],
  ])("says so when %s", async (_case, arrange, message) => {
    arrange();
    show();
    await userEvent.type(box(), "x");
    expect(await screen.findByText(new RegExp(message))).toBeInTheDocument();
  });

  it("ignores the answer to a query that was replaced", async () => {
    const answers: Array<(paths: string[]) => void> = [];
    ipc.fsSearchFiles.mockImplementation(() => new Promise<string[]>((resolve) => answers.push(resolve)));
    show();

    await userEvent.type(box(), "a");
    await waitFor(() => expect(answers).toHaveLength(1));
    await userEvent.type(box(), "b");
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => answers[1](["new.ts"]));
    await act(async () => answers[0](["old.ts"]));

    expect(screen.getByRole("button", { name: "new.ts" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "old.ts" })).not.toBeInTheDocument();
  });

  describe("with folders added to the workspace", () => {
    const found = (byFolder: Record<string, string[] | string>) =>
      ipc.fsSearchFiles.mockImplementation(async (folder: string) => {
        const answer = byFolder[folder];
        if (typeof answer === "string") throw answer;
        return answer;
      });
    const search = async () => {
      show(["/code/web"]);
      await userEvent.type(box(), "main");
    };

    it("searches them all and names the folder of the matches, even for the same path twice", async () => {
      found({ "/code/api": ["src/main.rs"], "/code/web": ["src/main.rs"] });
      await search();

      expect(await screen.findAllByRole("button", { name: "src/main.rs" })).toHaveLength(2);
      expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["api", "web"]);
    });

    it("opens a match inside its own folder", async () => {
      useAppStore.getState().addWorkspace("/code/api");
      found({ "/code/api": [], "/code/web": ["src/main.ts"] });
      await search();

      await userEvent.click(await screen.findByRole("button", { name: "src/main.ts" }));

      expect(useAppStore.getState().shownFile).toBe("/code/web/src/main.ts");
      expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["web"]);
    });

    it("keeps the matches of the others when one folder cannot be read", async () => {
      found({ "/code/api": ["src/main.rs"], "/code/web": "cannot read /code/web" });
      await search();

      expect(await screen.findByRole("button", { name: "src/main.rs" })).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent("cannot read /code/web");
    });

    it("says once that nothing matches anywhere", async () => {
      found({ "/code/api": [], "/code/web": [] });
      await search();

      expect(await screen.findByText("No matches")).toBeInTheDocument();
      expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    });
  });

  it("names no folder when there is only one", async () => {
    show();
    await userEvent.type(box(), "main");
    await screen.findByRole("button", { name: "src/main.rs" });
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });
});
