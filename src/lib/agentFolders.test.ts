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

describe("folderNote", () => {
  it("names every folder, quoted so that a shell would not run them", () => {
    expect(folderNote(["/code/api", "/code/my web"])).toBe("This workspace spans several folders, work across all of them: '/code/api' '/code/my web' ");
  });
});
