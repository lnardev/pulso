import { Braces, File, FileCode, FileImage, FileLock, FileText, SquareTerminal } from "lucide-react";
import { describe, expect, it } from "vitest";
import { MarkdownIcon } from "../components/MarkdownIcon";
import { fileIcon } from "./fileIcons";

describe("fileIcon", () => {
  it.each([
    ["README.md", MarkdownIcon, "text-icon-blue"],
    ["notes.txt", FileText, "text-icon-blue"],
    ["install.sh", SquareTerminal, "text-icon-red"],
    ["package.json", Braces, "text-icon-yellow"],
    ["main.rs", FileCode, "text-icon-orange"],
    ["App.TSX", FileCode, "text-icon-blue"],
    ["logo.svg", FileImage, "text-icon-purple"],
    ["Cargo.lock", FileLock, "text-muted"],
    ["manifest.tsv", File, "text-muted"],
    [".gitignore", File, "text-muted"],
    ["archive.constructor", File, "text-muted"],
  ])("picks the icon and colour of %s", (name, Icon, color) => {
    expect(fileIcon(name)).toEqual({ Icon, color });
  });
});
