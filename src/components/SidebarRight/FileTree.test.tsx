import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { useGitStore } from "../../store/useGitStore";
import { FileTree } from "./FileTree";

const ipc = vi.hoisted(() => ({
  fsReadDir: vi.fn(),
  openInIde: vi.fn(async () => {}),
  fsCreateFile: vi.fn(async () => {}),
  projectCreate: vi.fn(async () => ""),
  openInFileManager: vi.fn(async () => {}),
  fsRename: vi.fn(async () => {}),
  fsDuplicate: vi.fn(async () => "/code/api/mi año copy.md"),
  fsDelete: vi.fn(async () => {}),
  confirmDelete: vi.fn(async () => true),
  pickDirectory: vi.fn(async () => "/code/web" as string | null),
}));
vi.mock("../../lib/tauri", () => ipc);
const clipboard = vi.hoisted(() => ({ copy: vi.fn() }));
vi.mock("../../lib/copy", () => clipboard);

const folder = (path: string) => ({ name: path.split("/").at(-1), path, isDir: true });
const file = (path: string) => ({ name: path.split("/").at(-1), path, isDir: false });

const disk: Record<string, unknown[]> = {
  "/code/api": [folder("/code/api/src"), folder("/code/api/empty"), folder("/code/api/locked"), file("/code/api/mi año.md")],
  "/code/api/src": [file("/code/api/src/main.rs")],
  "/code/api/empty": [],
  "/code/web": [folder("/code/web/pages"), file("/code/web/index.html")],
  "/code/web/pages": [file("/code/web/pages/home.tsx")],
};

const button = (name: string) => screen.findByRole("button", { name });

describe("FileTree", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(useAppStore.getInitialState());
    useGitStore.setState(useGitStore.getInitialState());
    ipc.fsReadDir.mockImplementation(async (path: string) => {
      const entries = disk[path];
      if (!entries) throw `cannot read ${path}: Permission denied`;
      return entries;
    });
  });

  it("reads a folder only once it is opened", async () => {
    render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
    const src = await button("src");
    expect(src).toHaveAttribute("aria-expanded", "false");
    expect(ipc.fsReadDir).toHaveBeenCalledTimes(1);

    await userEvent.click(src);

    expect(await button("main.rs")).toBeInTheDocument();
    expect(ipc.fsReadDir).toHaveBeenLastCalledWith("/code/api/src");
  });

  it("draws a guide line down each open folder, and none for a closed one", async () => {
    const { container } = render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
    const src = await button("src");
    expect(container.querySelectorAll("[data-guide]")).toHaveLength(0);

    await userEvent.click(src);
    await button("main.rs");
    expect(container.querySelectorAll("[data-guide]")).toHaveLength(1);

    await userEvent.click(src);
    expect(container.querySelectorAll("[data-guide]")).toHaveLength(0);
  });

  it("reads the open folders again when the disk changes", async () => {
    render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
    await userEvent.click(await button("src"));
    await button("main.rs");
    ipc.fsReadDir.mockClear();

    act(() => useAppStore.getState().diskChanged());

    await waitFor(() => expect(ipc.fsReadDir).toHaveBeenCalledWith("/code/api/src"));
    expect(ipc.fsReadDir).toHaveBeenCalledWith("/code/api");
  });

  it("reloads the open folders on refresh and closes them all on collapse", async () => {
    render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
    await userEvent.click(await button("src"));
    await button("main.rs");
    ipc.fsReadDir.mockClear();

    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await button("main.rs")).toBeInTheDocument();
    expect(ipc.fsReadDir.mock.calls.map(([path]) => path).sort()).toEqual(["/code/api", "/code/api/src"]);

    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(screen.queryByRole("button", { name: "main.rs" })).not.toBeInTheDocument();
  });

  it("says a folder is empty, and shows a read error without losing the rest", async () => {
    render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);

    await userEvent.click(await button("empty"));
    expect(await screen.findByText("Empty folder")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "locked" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Permission denied");
    expect(screen.getByRole("button", { name: "mi año.md" })).toBeInTheDocument();
  });

  const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));

  it("creates a file at the top of the project and reads the folder again", async () => {
    render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
    await button("src");
    ipc.fsReadDir.mockClear();

    await click("New file");
    await userEvent.type(screen.getByRole("textbox", { name: "New file in api" }), "notes.txt{Enter}");

    expect(ipc.fsCreateFile).toHaveBeenCalledWith("/code/api", "notes.txt");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(ipc.fsReadDir).toHaveBeenCalledWith("/code/api");
  });

  it("creates inside the folder last opened, or beside the file last clicked", async () => {
    render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
    await userEvent.click(await button("src"));

    await click("New folder");
    await userEvent.type(screen.getByRole("textbox", { name: "New folder in src" }), "util{Enter}");
    expect(ipc.projectCreate).toHaveBeenCalledWith("/code/api/src", "util");

    await click("mi año.md");
    await click("New file");
    expect(screen.getByRole("textbox", { name: "New file in api" })).toBeInTheDocument();
  });

  it("goes back to the folder above when the chosen one is closed", async () => {
    render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
    await userEvent.click(await button("src"));
    await click("src");

    await click("New file");

    expect(screen.getByRole("textbox", { name: "New file in api" })).toBeInTheDocument();
  });

  it("says why nothing was created, keeping what was written", async () => {
    ipc.fsCreateFile.mockRejectedValueOnce("cannot create a: File exists");
    render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
    await button("src");

    await click("New file");
    await userEvent.type(screen.getByRole("textbox"), "a{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent("File exists");
    expect(screen.getByRole("textbox")).toHaveValue("a");
  });

  const rows = () => screen.getAllByRole("listitem").map((row) => row.querySelector("input") ? "(field)" : row.textContent);

  it.each([
    ["New file", ["src", "empty", "locked", "(field)", "mi año.md"]],
    ["New folder", ["(field)", "src", "empty", "locked", "mi año.md"]],
  ])("writes the name of a %s in its place in the tree", async (tool, expected) => {
    render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
    await button("src");

    await click(tool);

    expect(rows()).toEqual(expected);
    expect(screen.getByRole("textbox")).toHaveFocus();
  });

  it("opens a closed folder, even an empty one, to write inside it", async () => {
    render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);

    fireEvent.contextMenu(await button("empty"));
    await userEvent.click(screen.getByRole("menuitem", { name: "New file" }));

    expect(await screen.findByRole("textbox", { name: "New file in empty" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "empty" })).toHaveAttribute("aria-expanded", "true");
  });

  it("opens the file it has just created", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
    await button("src");

    await click("New file");
    await userEvent.keyboard("notes.txt{Enter}");

    await waitFor(() => expect(useAppStore.getState().shownFile).toBe("/code/api/notes.txt"));
  });

  it("leaves out the spaces around a name, both to create and to open it", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
    await button("src");

    await click("New file");
    await userEvent.keyboard(" notes.txt {Enter}");

    expect(ipc.fsCreateFile).toHaveBeenCalledWith("/code/api", "notes.txt");
    await waitFor(() => expect(useAppStore.getState().shownFile).toBe("/code/api/notes.txt"));
  });

  it("creates what was written when the field is left", async () => {
    render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
    await button("src");

    await click("New folder");
    await userEvent.keyboard("util");
    await userEvent.tab();

    expect(ipc.projectCreate).toHaveBeenCalledExactlyOnceWith("/code/api", "util");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("drops the new name on Escape or when it is left empty", async () => {
    render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
    await button("src");

    await click("New file");
    await userEvent.keyboard("draft{Escape}");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

    await click("New file");
    await userEvent.keyboard("{Enter}");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(ipc.fsCreateFile).not.toHaveBeenCalled();
  });

  it("hides and shows hidden files", async () => {
    ipc.fsReadDir.mockResolvedValue([file("/code/api/.env.example"), file("/code/api/a.ts")]);
    render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
    await button(".env.example");
    const eye = screen.getByRole("button", { name: "Show hidden files" });
    expect(eye).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(eye);
    expect(screen.queryByRole("button", { name: ".env.example" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "a.ts" })).toBeInTheDocument();

    await userEvent.click(eye);
    expect(screen.getByRole("button", { name: ".env.example" })).toBeInTheDocument();
  });

  it("opens a file in a tab and marks it in the tree", async () => {
    useAppStore.getState().addWorkspace("/code/api");
    render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);

    await userEvent.click(await button("mi año.md"));

    expect(useAppStore.getState().shownFile).toBe("/code/api/mi año.md");
    expect(await button("mi año.md")).toHaveAttribute("aria-current", "true");
    expect(ipc.openInIde).not.toHaveBeenCalled();
  });

  it("opens a file in the chosen editor instead, and says why it did not", async () => {
    useAppStore.setState({ ide: "zed" });
    useAppStore.getState().setPreferences({ filesInPulso: false });
    useAppStore.getState().addWorkspace("/code/api");
    ipc.openInIde.mockRejectedValueOnce("zed is not installed or not on your PATH");
    render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);

    await userEvent.click(await button("mi año.md"));

    expect(ipc.openInIde).toHaveBeenCalledWith("/code/api/mi año.md", "zed");
    expect(useAppStore.getState().files).toEqual([]);
    expect(await screen.findByRole("alert")).toHaveTextContent("zed is not installed");
  });

  describe("menu of an entry", () => {
    const rightClick = async (name: string) => fireEvent.contextMenu(await button(name));
    const pick = (name: string) => userEvent.click(screen.getByRole("menuitem", { name }));

    it("opens on a right click, with what can be done to the entry", async () => {
      render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);

      await rightClick("mi año.md");

      const menu = screen.getByRole("menu", { name: "File actions" });
      expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
        "New file",
        "New folder",
        "Copy path",
        "Copy relative path",
        "Open in file manager",
        "Rename",
        "Duplicate",
        "Delete",
      ]);
    });

    it("copies the whole path, or the one from the project", async () => {
      render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
      await userEvent.click(await button("src"));
      await button("main.rs");

      await rightClick("main.rs");
      await pick("Copy path");
      expect(clipboard.copy).toHaveBeenLastCalledWith("/code/api/src/main.rs");

      await rightClick("main.rs");
      await pick("Copy relative path");
      expect(clipboard.copy).toHaveBeenLastCalledWith("src/main.rs");
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    it("shows a folder in the file manager, and the folder holding a file", async () => {
      render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
      await userEvent.click(await button("src"));
      await button("main.rs");

      await rightClick("src");
      await pick("Open in file manager");
      expect(ipc.openInFileManager).toHaveBeenLastCalledWith("/code/api/src");

      await rightClick("main.rs");
      await pick("Open in file manager");
      expect(ipc.openInFileManager).toHaveBeenLastCalledWith("/code/api/src");
    });

    it("starts a new file inside the folder, or beside the file, that was clicked", async () => {
      render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
      await button("src");

      await rightClick("src");
      await pick("New file");
      expect(await screen.findByRole("textbox", { name: "New file in src" })).toBeInTheDocument();

      await userEvent.keyboard("{Escape}");
      await rightClick("mi año.md");
      await pick("New folder");
      expect(screen.getByRole("textbox", { name: "New folder in api" })).toBeInTheDocument();
    });

    it("renames in place, and reads the folder again", async () => {
      render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
      await button("src");
      ipc.fsReadDir.mockClear();

      await rightClick("mi año.md");
      await pick("Rename");
      await userEvent.type(screen.getByRole("textbox", { name: "Rename mi año.md" }), "{Control>}a{/Control}notes.md{Enter}");

      expect(ipc.fsRename).toHaveBeenCalledWith("/code/api", "/code/api/mi año.md", "notes.md");
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      await waitFor(() => expect(ipc.fsReadDir).toHaveBeenCalledWith("/code/api"));
    });

    it("leaves the name as it was on Escape or when it is not changed", async () => {
      render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);

      await rightClick("mi año.md");
      await pick("Rename");
      await userEvent.type(screen.getByRole("textbox"), "x{Escape}");
      await rightClick("mi año.md");
      await pick("Rename");
      await userEvent.type(screen.getByRole("textbox"), "{Enter}");

      expect(ipc.fsRename).not.toHaveBeenCalled();
    });

    it("says why it could not rename", async () => {
      ipc.fsRename.mockRejectedValueOnce("notes.md already exists");
      render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);

      await rightClick("mi año.md");
      await pick("Rename");
      await userEvent.type(screen.getByRole("textbox"), "{Control>}a{/Control}notes.md{Enter}");

      await waitFor(() => expect(useAppStore.getState().notice).toContain("already exists"));
    });

    it("duplicates and reads the folder again", async () => {
      render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
      await button("src");
      ipc.fsReadDir.mockClear();

      await rightClick("mi año.md");
      await pick("Duplicate");

      expect(ipc.fsDuplicate).toHaveBeenCalledWith("/code/api", "/code/api/mi año.md");
      await waitFor(() => expect(ipc.fsReadDir).toHaveBeenCalledWith("/code/api"));
    });

    it("moves to the trash only after asking", async () => {
      render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);
      await button("src");

      ipc.confirmDelete.mockResolvedValueOnce(false);
      await rightClick("mi año.md");
      await pick("Delete");
      await waitFor(() => expect(ipc.confirmDelete).toHaveBeenCalledWith("mi año.md"));
      expect(ipc.fsDelete).not.toHaveBeenCalled();

      await rightClick("mi año.md");
      await pick("Delete");
      await waitFor(() => expect(ipc.fsDelete).toHaveBeenCalledWith("/code/api", "/code/api/mi año.md"));
    });

    it("says why it could not delete", async () => {
      ipc.fsDelete.mockRejectedValueOnce("cannot move it to the trash");
      render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);

      await rightClick("mi año.md");
      await pick("Delete");

      await waitFor(() => expect(useAppStore.getState().notice).toContain("trash"));
    });

    it("says why the folder could not be shown", async () => {
      ipc.openInFileManager.mockRejectedValueOnce("not a folder");
      render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);

      await rightClick("src");
      await pick("Open in file manager");

      expect(useAppStore.getState().notice).toContain("not a folder");
    });
  });

  describe("more folders", () => {
    const withWeb = () => {
      useAppStore.getState().addWorkspace("/code/api");
      useAppStore.getState().addFolder(useAppStore.getState().workspaces[0].id, "/code/web");
    };
    const workspace = () => useAppStore.getState().workspaces[0];

    it("shows a single folder as it always did, with no title", async () => {
      render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);

      await button("src");

      expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    });

    it("shows each folder under its own name", async () => {
      withWeb();
      render(<FileTree root="/code/api" folders={workspace().folders ?? []} workspaceId={workspace().id} />);

      expect(await screen.findByRole("heading", { name: "api" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "web" })).toBeInTheDocument();
      expect(await button("src")).toBeInTheDocument();
      expect(await button("index.html")).toBeInTheDocument();
    });

    it("folds a folder under its title and opens it again, leaving the others as they are", async () => {
      withWeb();
      render(<FileTree root="/code/api" folders={workspace().folders ?? []} workspaceId={workspace().id} />);
      await button("index.html");

      const title = screen.getByRole("button", { name: "web" });
      expect(title).toHaveAttribute("aria-expanded", "true");
      await userEvent.click(title);

      expect(title).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("button", { name: "index.html" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "src" })).toBeInTheDocument();

      await userEvent.click(title);
      expect(await button("index.html")).toBeInTheDocument();
    });

    it("adds the folder that is picked, and says nothing when the picker is closed", async () => {
      useAppStore.getState().addWorkspace("/code/api");
      const { id } = workspace();
      ipc.pickDirectory.mockResolvedValueOnce(null);
      render(<FileTree root="/code/api" folders={[]} workspaceId={id} />);

      await click("Add folder");
      expect(workspace().folders).toBeUndefined();

      await click("Add folder");
      await waitFor(() => expect(workspace().folders).toEqual(["/code/web"]));
      expect(ipc.pickDirectory).toHaveBeenLastCalledWith("Add folder");
    });

    it("lets an entry of the other folder be changed inside that folder", async () => {
      withWeb();
      render(<FileTree root="/code/api" folders={workspace().folders ?? []} workspaceId={workspace().id} />);

      fireEvent.contextMenu(await button("index.html"));
      await userEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));

      expect(ipc.fsDuplicate).toHaveBeenCalledWith("/code/web", "/code/web/index.html");
    });

    it("stops showing a folder from its menu, never the main one", async () => {
      withWeb();
      render(<FileTree root="/code/api" folders={workspace().folders ?? []} workspaceId={workspace().id} />);

      fireEvent.contextMenu(await screen.findByRole("heading", { name: "api" }));
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();

      fireEvent.contextMenu(screen.getByRole("heading", { name: "web" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Remove folder" }));

      expect(workspace().folders).toEqual([]);
    });
  });

  describe("changes of git", () => {
    const changed = (path: string, kind: "modified" | "untracked") => ({ path, oldPath: null, kind, staged: null, unstaged: { added: 1, removed: 0 } });
    const withStatus = (cwd: string, prefix = "") =>
      useGitStore.setState({ cwd, status: { branch: "main", upstream: null, ahead: 0, behind: 0, prefix, files: [changed(`${prefix}mi año.md`, "modified"), changed(`${prefix}src/main.rs`, "untracked")] } });
    const show = () => render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);

    it("says which files changed and which folders hold a change", async () => {
      withStatus("/code/api");
      show();

      expect(await screen.findByRole("button", { name: /mi año\.md.*modified/ })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /src.*has changes/ })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "empty" })).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: /src/ }));
      expect(await screen.findByRole("button", { name: /main\.rs.*untracked/ })).toBeInTheDocument();
    });

    it("finds them when the workspace is a folder inside the repository", async () => {
      withStatus("/code/api", "packages/api/");
      show();

      expect(await screen.findByRole("button", { name: /mi año\.md.*modified/ })).toBeInTheDocument();
    });

    it("marks a folder that is not the one in the Git store with its own status", async () => {
      withStatus("/code/web");
      const own = { branch: "main", upstream: null, ahead: 0, behind: 0, prefix: "", files: [changed("mi año.md", "modified")] };
      render(<FileTree root="/code/api" folders={["/code/web"]} workspaceId="w1" statuses={{ "/code/api": own }} />);

      expect(await screen.findByRole("button", { name: /mi año\.md.*modified/ })).toBeInTheDocument();
    });

    it("marks nothing with the status of another folder", async () => {
      withStatus("/code/other");
      show();

      expect(await button("mi año.md")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "src" })).toBeInTheDocument();
    });
  });

  it("writes its names at the size chosen for the tree, not at that of the interface", async () => {
    render(<FileTree root="/code/api" folders={[]} workspaceId="w1" />);

    expect(await button("src")).toHaveClass("tree-text");
    expect(await button("src")).not.toHaveClass("text-sm");
  });

  it("writes the name of each added folder at the size of the tree too", async () => {
    render(<FileTree root="/code/api" folders={["/code/web"]} workspaceId="w1" />);

    const title = await screen.findByRole("heading", { name: "web" });
    expect(title).toHaveClass("tree-text");
    expect(title).not.toHaveClass("text-sm");
  });
});
