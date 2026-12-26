import { describe, expect, it } from "vitest";
import { folderNote, FOLDER_AGENTS, launchCommand } from "./agentFolders";

const byName = (name: string) => FOLDER_AGENTS.find((agent) => agent.name === name)!;

describe("launchCommand", () => {
  it.each([
    ["Claude", "claude --add-dir '/code/web' --add-dir '/code/docs'"],
    ["Codex", "codex --add-dir '/code/web' --add-dir '/code/docs'"],
    ["Gemini", "gemini --include-directories '/code/web' --include-directories '/code/docs'"],
    ["Command Code", "commandcode --add-dir '/code/web' --add-dir '/code/docs'"],
  ])("gives %s every extra folder with its own flag", (name, command) => {
    expect(launchCommand(byName(name), ["/code/web", "/code/docs"])).toBe(command);
  });

  it("keeps a path with shell characters as one literal argument", () => {
    expect(launchCommand(byName("Claude"), ["/code/my app's $HOME; rm -x"])).toBe(`claude --add-dir '/code/my app'\\''s $HOME; rm -x'`);
  });

  it.each(["/code/a\nb", "/code/a\rb", "/code/a\u0003b", "/code/a\tb"])("builds nothing for %j, which the terminal would read as a key", (folder) => {
    expect(launchCommand(byName("Claude"), ["/code/web", folder])).toBeNull();
    expect(folderNote(["/code/api", folder])).toBeNull();
  });
});

describe("launchCommand with a first message", () => {
  const claude = byName("Claude");

  it("starts Claude with the task as its first message", () => {
    expect(launchCommand(claude, [], "fix the login")).toBe("claude 'fix the login'");
  });

  it.each([
    ["it's $(rm -rf ~) `now` !", `claude 'it'\\''s $(rm -rf ~) \`now\` !'`],
    ["--dangerously-skip-permissions now", "claude -- '--dangerously-skip-permissions now'"],
    // One word alone could name a command of claude.
    ["update", "claude 'update '"],
  ])("keeps %j a message, never an order or an option", (text, command) => {
    expect(launchCommand(claude, [], text)).toBe(command);
  });

  it.each(["Codex", "Gemini", "Command Code"])("starts %s without it", (name) => {
    expect(launchCommand(byName(name), [], "fix the login")).toBe(byName(name).program);
  });

  it.each(["two\nlines", "bell\u0007", "x ".repeat(600), "á ".repeat(350)])("builds nothing for a message the terminal would not take whole", (text) => {
    expect(launchCommand(claude, [], text)).toBeNull();
  });
});

describe("folderNote", () => {
  it("names every folder, quoted so that a shell would not run them", () => {
    expect(folderNote(["/code/api", "/code/my web"])).toBe("This workspace spans several folders, work across all of them: '/code/api' '/code/my web' ");
  });

  it("keeps the backslashes of a Windows path, which the agent reads and no shell does", () => {
    expect(folderNote([String.raw`C:\code\api`])).toBe(String.raw`This workspace spans several folders, work across all of them: 'C:\code\api' `);
  });
});

describe("quoting for any shell", () => {
  const claude = byName("Claude");

  // fish reads \' and \\ as escapes even between single quotes, so neither may sit inside them.
  it.each([
    [String.raw`a\' ; echo INJECTED #`, String.raw`claude 'a'\\''\'' ; echo INJECTED #'`],
    [String.raw`ends in \ `.trimEnd(), String.raw`claude 'ends in '\\''`],
    [String.raw`x ''\\ y`, String.raw`claude 'x '\'''\'''\\''\\' y'`],
  ])("keeps quotes and backslashes outside the quotes of %j", (text, command) => {
    expect(launchCommand(claude, [], text)).toBe(command);
  });

  it("quotes a folder the same way", () => {
    expect(launchCommand(claude, [String.raw`/code/a\b`])).toBe(String.raw`claude --add-dir '/code/a'\\'b'`);
  });

  it("counts the escaped command against the longest line", () => {
    expect(launchCommand(claude, [], `x ${"\\".repeat(300)}`)).toBeNull();
  });
});
