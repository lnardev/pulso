import { render, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { TabBar } from "./TabBar";

const tabs = () => screen.getAllByRole("tab").map((tab) => tab.textContent);
const tab = (name: string) => screen.getByRole("tab", { name });
const menu = () => screen.queryByRole("menu", { name: "Tab actions" });
const items = () => within(menu() as HTMLElement).getAllByRole("menuitem");
const item = (name: RegExp) => within(menu() as HTMLElement).getByRole("menuitem", { name });
const nameField = () => screen.queryByRole("textbox", { name: "Tab name" });

/** Terminals 1 to 3 in one bar and `notes.md`, which has the focus, in another. */
function open(): UserEvent {
  const user = userEvent.setup();
  const state = useAppStore.getState();
  state.addWorkspace("/code/api");
  state.addTab();
  state.addTab();
  state.addTab();
  useAppStore.getState().setSession(useAppStore.getState().tabs[0].id, "ee8a9581-1111-2222-3333-444455556666");
  state.openFile("/code/api/notes.md");
  render(
    <>
      <TabBar />
      <TabBar pane={useAppStore.getState().files[0].paneId} />
    </>,
  );
  return user;
}

async function choose(user: UserEvent, on: string, what: RegExp): Promise<void> {
  await user.pointer({ keys: "[MouseRight]", target: tab(on) });
  await user.click(item(what));
}

describe("tab menu", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState()));

  it("offers what can be done with a terminal, and dims what has nothing to close", async () => {
    const user = open();

    await user.pointer({ keys: "[MouseRight]", target: tab("Terminal 1") });

    expect(items().map((entry) => entry.textContent)).toEqual(["Copy terminal idee8a958", "Rename", "Close to the left", "Close to the right", "Close other tabs", "Close"]);
    expect(item(/left/)).toBeDisabled();
    expect(item(/right/)).toBeEnabled();
  });

  it("copies a terminal's id, or a file's path", async () => {
    const user = open();

    await choose(user, "Terminal 1", /Copy terminal id/);
    expect(await navigator.clipboard.readText()).toBe("ee8a9581-1111-2222-3333-444455556666");
    expect(menu()).not.toBeInTheDocument();

    await choose(user, "notes.md", /Copy path/);
    expect(await navigator.clipboard.readText()).toBe("/code/api/notes.md");
  });

  it("has no id to copy for a terminal that has not started", async () => {
    const user = open();
    await user.pointer({ keys: "[MouseRight]", target: tab("Terminal 2") });
    expect(item(/Copy terminal id/)).toBeDisabled();
  });

  it("says so when the clipboard refuses", async () => {
    const user = open();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce("not allowed");

    await choose(user, "notes.md", /Copy path/);

    expect(useAppStore.getState().notice).toContain("not allowed");
  });

  it.each([
    [/left/, ["Terminal 2", "Terminal 3", "notes.md"]],
    [/right/, ["Terminal 1", "Terminal 2", "notes.md"]],
    [/other/, ["Terminal 2", "notes.md"]],
    [/^Close$/, ["Terminal 1", "Terminal 3", "notes.md"]],
  ])("closes %s from the middle tab", async (what, left) => {
    const user = open();
    await choose(user, "Terminal 2", what);
    expect(tabs()).toEqual(left);
  });

  it("brings the clicked tab forward when the one in front is closed", async () => {
    const user = open();
    const first = useAppStore.getState().tabs[0].id;

    await choose(user, "Terminal 1", /other/);

    expect(tabs()).toEqual(["Terminal 1", "notes.md"]);
    expect(tab("Terminal 1")).toHaveAttribute("aria-selected", "true");
    expect(useAppStore.getState().tabs[0].id).toBe(first);
  });

  it("leaves the tab in front where it was when it survives", async () => {
    const user = open();
    await choose(user, "Terminal 2", /left/);
    expect(useAppStore.getState().shownFile).toBe("/code/api/notes.md");
  });

  it("renames a terminal, until the name is cleared", async () => {
    const user = open();

    await choose(user, "Terminal 1", /Rename/);
    expect(nameField()).toHaveFocus();
    expect(nameField()).toHaveValue("Terminal 1");
    await user.keyboard("server{Enter}");
    expect(tabs()[0]).toBe("server");

    await choose(user, "server", /Rename/);
    await user.clear(nameField() as HTMLElement);
    await user.keyboard("{Enter}");
    expect(tabs()[0]).toBe("Terminal 1");
  });

  it.each([
    ["{Escape}", "Terminal 1"],
    ["{Tab}", "server"],
  ])("ends renaming with %s, leaving %s", async (way, name) => {
    const user = open();
    await choose(user, "Terminal 1", /Rename/);

    await user.keyboard(`server${way}`);

    expect(nameField()).not.toBeInTheDocument();
    expect(tabs()[0]).toBe(name);
  });

  it("keeps the Enter that ends a rename out of what gets the focus back", async () => {
    const user = open();
    // As the terminal, which reads what is typed into a text area.
    const holder = document.body.appendChild(document.createElement("textarea"));
    holder.focus();

    await choose(user, "Terminal 1", /Rename/);
    await user.keyboard("server{Enter}");

    expect(holder).toHaveFocus();
    expect(holder).toHaveValue("");
    holder.remove();
  });

  it("gives the focus back to what had it", async () => {
    const user = open();
    const holder = document.body.appendChild(document.createElement("input"));
    holder.focus();

    await user.pointer({ keys: "[MouseRight>]", target: tab("Terminal 1") });
    await user.keyboard("{Escape}");
    expect(menu()).not.toBeInTheDocument();
    expect(holder).toHaveFocus();

    await choose(user, "Terminal 1", /Rename/);
    await user.keyboard("{Enter}");
    expect(holder).toHaveFocus();
    holder.remove();
  });
});
