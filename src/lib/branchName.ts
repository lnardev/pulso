const LONGEST = 50;

/** A branch proposed from free text: its Latin words joined by dashes, empty when it has none. */
export function branchFrom(text: string): string {
  const words = text
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .toLowerCase()
    .match(/[a-z0-9]+/g);
  let name = "";
  for (const word of words ?? []) {
    const longer = name ? `${name}-${word}` : word;
    if (longer.length > LONGEST) return name || word.slice(0, LONGEST);
    name = longer;
  }
  return name;
}
