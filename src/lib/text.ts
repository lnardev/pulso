/** The lines of a file, without the carriage returns of Windows endings. */
export const linesOf = (text: string): string[] => text.replaceAll("\r", "").split("\n");

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const [value, unit] = bytes < 1024 * 1024 ? [bytes / 1024, "KB"] : [bytes / (1024 * 1024), "MB"];
  return `${value.toFixed(1)} ${unit}`;
}
