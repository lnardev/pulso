import { File, FileBraces, FileCode, FileImage, FileLock, FileText } from "lucide-react";
import { describe, expect, it } from "vitest";
import { fileIcon } from "./fileIcons";

describe("fileIcon", () => {
  it.each([
    ["main.rs", FileCode],
    ["App.TSX", FileCode],
    ["package.json", FileBraces],
    ["README.md", FileText],
    ["logo.svg", FileImage],
    ["Cargo.lock", FileLock],
    ["Makefile", File],
    [".gitignore", File],
    ["archive.constructor", File],
  ])("picks the icon for %s by its extension", (name, icon) => {
    expect(fileIcon(name)).toBe(icon);
  });
});
