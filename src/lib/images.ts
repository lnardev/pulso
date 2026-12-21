const MIME: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  bmp: "image/bmp",
  avif: "image/avif",
};

/** The type of a picture the window can draw, from the end of its name; `null` for any other file. */
export function imageType(path: string): string | null {
  const dot = path.lastIndexOf(".");
  return dot < 0 ? null : (MIME[path.slice(dot + 1).toLowerCase()] ?? null);
}
