import { afterEach, describe, expect, it, vi } from "vitest";
import { baseName, parentPath, relativePath, slashed } from "./paths";

const on = (system: string): void => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(system);
};

describe("paths", () => {
  afterEach(() => vi.restoreAllMocks());

  it("writes a path the way git does, keeping a backslash that is part of a name", () => {
    on("Windows");
    expect(slashed("src\\lib\\a.ts")).toBe("src/lib/a.ts");
    on("Mac");
    expect(slashed("src/odd\\name")).toBe("src/odd\\name");
  });

  it.each([
    ["/code/api", "api", "/code"],
    ["/code/api/", "api", "/code"],
    ["/code", "code", "/"],
    ["/code/odd\\name", "odd\\name", "/code"],
  ])("reads %s where only a slash separates", (path, name, parent) => {
    on("Mac");
    expect([baseName(path), parentPath(path)]).toEqual([name, parent]);
  });

  it.each([
    ["C:\\code\\api", "api", "C:\\code"],
    ["C:\\code\\api\\", "api", "C:\\code"],
    ["C:\\code", "code", "C:\\"],
    ["C:\\code/api", "api", "C:\\code"],
  ])("reads %s on Windows", (path, name, parent) => {
    on("Windows");
    expect([baseName(path), parentPath(path)]).toEqual([name, parent]);
  });

  it("has no name for a root, so the path itself can be shown", () => {
    on("Mac");
    expect(baseName("/")).toBe("/");
    expect(parentPath("notes.md")).toBe("");
  });

  it("names a path from the folder it is in, and keeps the whole path when it is elsewhere", () => {
    on("Mac");
    expect(relativePath("/code/api", "/code/api/src/main.rs")).toBe("src/main.rs");
    expect(relativePath("/code/api/", "/code/api/src")).toBe("src");
    expect(relativePath("/code/api", "/code/api")).toBe("");
    expect(relativePath("/code/api", "/code/apiary/x.md")).toBe("/code/apiary/x.md");
    on("Windows");
    expect(relativePath("C:\\code\\api", "C:\\code\\api\\src\\main.rs")).toBe("src\\main.rs");
  });
});
