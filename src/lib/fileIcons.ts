import { File as PlainFile, FileBraces, FileCode, FileImage, FileLock, FileText, type LucideIcon } from "lucide-react";

const KINDS: ReadonlyArray<[LucideIcon, string[]]> = [
  [FileCode, ["c", "cpp", "css", "go", "h", "html", "java", "js", "jsx", "mjs", "php", "py", "rb", "rs", "sh", "swift", "ts", "tsx"]],
  [FileBraces, ["json", "toml", "xml", "yaml", "yml"]],
  [FileText, ["md", "mdx", "txt"]],
  [FileImage, ["gif", "icns", "ico", "jpeg", "jpg", "png", "svg", "webp"]],
  [FileLock, ["lock"]],
];

const BY_EXTENSION = new Map(KINDS.flatMap(([icon, extensions]) => extensions.map((extension) => [extension, icon] as const)));

export function fileIcon(name: string): LucideIcon {
  const dot = name.lastIndexOf(".");
  // A leading dot names a hidden file, not an extension.
  const icon = dot > 0 ? BY_EXTENSION.get(name.slice(dot + 1).toLowerCase()) : undefined;
  return icon ?? PlainFile;
}
