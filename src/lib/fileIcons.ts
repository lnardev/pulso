import { Braces, File as PlainFile, FileCode, FileImage, FileLock, FileText, SquareTerminal } from "lucide-react";
import type { ComponentType } from "react";
import { MarkdownIcon } from "../components/MarkdownIcon";

export interface FileIcon {
  Icon: ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>;
  color: string;
}

const KINDS: ReadonlyArray<[FileIcon, string[]]> = [
  [{ Icon: MarkdownIcon, color: "text-icon-blue" }, ["md", "mdx"]],
  [{ Icon: FileText, color: "text-icon-blue" }, ["txt"]],
  [{ Icon: SquareTerminal, color: "text-icon-red" }, ["bash", "sh", "zsh"]],
  [{ Icon: Braces, color: "text-icon-yellow" }, ["json", "toml", "yaml", "yml"]],
  [{ Icon: FileCode, color: "text-icon-blue" }, ["go", "ts", "tsx"]],
  [{ Icon: FileCode, color: "text-icon-yellow" }, ["cjs", "js", "jsx", "mjs"]],
  [{ Icon: FileCode, color: "text-icon-orange" }, ["html", "rs", "swift", "xml"]],
  [{ Icon: FileCode, color: "text-icon-green" }, ["py"]],
  [{ Icon: FileCode, color: "text-icon-purple" }, ["c", "cpp", "css", "h", "java", "kt", "php", "rb"]],
  [{ Icon: FileImage, color: "text-icon-purple" }, ["gif", "icns", "ico", "jpeg", "jpg", "png", "svg", "webp"]],
  [{ Icon: FileLock, color: "text-muted" }, ["lock"]],
];

const BY_EXTENSION = new Map(KINDS.flatMap(([icon, extensions]) => extensions.map((extension) => [extension, icon] as const)));
const PLAIN: FileIcon = { Icon: PlainFile, color: "text-muted" };

export function fileIcon(name: string): FileIcon {
  const dot = name.lastIndexOf(".");
  // A leading dot names a hidden file, not an extension.
  const icon = dot > 0 ? BY_EXTENSION.get(name.slice(dot + 1).toLowerCase()) : undefined;
  return icon ?? PLAIN;
}
