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

/** `name` inside `folder`, joined with the separator the folder is written with. */
export function joinPath(folder: string, name: string): string {
  const windows = navigator.userAgent.includes("Windows") && folder.includes("\\");
  if (separator().test(folder.slice(-1))) return `${folder}${name}`;
  return `${folder}${windows ? "\\" : "/"}${name}`;
}

/** The folder holding `path`, keeping the separator of a root; empty when it names none. */
export function parentPath(path: string): string {
  const { start } = lastPart(path);
  const parent = path.slice(0, Math.max(start - 1, 0));
  return start > 0 && (parent === "" || parent.endsWith(":")) ? path.slice(0, start) : parent;
}

/** `path` with the `/` that git writes, whatever the system separates with. */
export const slashed = (path: string): string => path.split(separator()).join("/");

/** `path` as written from `root`; the whole path when it is not inside it. */
export function relativePath(root: string, path: string): string {
  const base = root.slice(0, lastPart(root).end);
  if (path === base) return "";
  const inside = path.startsWith(base) && separator().test(path[base.length] ?? "");
  return inside ? path.slice(base.length + 1) : path;
}

/** Whether `path` is `folder` or sits inside it. */
export const isInside = (folder: string, path: string): boolean => path === folder || relativePath(slashed(folder), slashed(path)) !== slashed(path);

/** `path` with the home directory written as `~`; an empty `home` leaves it as it is. */
export function homePath(home: string, path: string): string {
  const inside = home ? relativePath(home, path) : path;
  if (inside === path) return path;
  return inside ? `~/${slashed(inside)}` : "~";
}
