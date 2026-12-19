/** Windows separates with either slash; elsewhere a backslash is part of a name. */
const separator = (): RegExp => (navigator.userAgent.includes("Windows") ? /[\\/]/ : /\//);

/** Where the last part of `path` starts and ends, leaving out trailing separators. */
function lastPart(path: string): { start: number; end: number } {
  const slash = separator();
  let end = path.length;
  while (end > 0 && slash.test(path[end - 1] ?? "")) end -= 1;
  let start = end;
  while (start > 0 && !slash.test(path[start - 1] ?? "")) start -= 1;
  return { start, end };
}

/** The name at the end of `path`; a root is its own name. */
export function baseName(path: string): string {
  const { start, end } = lastPart(path);
  return path.slice(start, end) || path;
}

/** The folder holding `path`, keeping the separator of a root; empty when it names none. */
export function parentPath(path: string): string {
  const { start } = lastPart(path);
  const parent = path.slice(0, Math.max(start - 1, 0));
  return start > 0 && (parent === "" || parent.endsWith(":")) ? path.slice(0, start) : parent;
}
