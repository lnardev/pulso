import { baseName } from "./paths";

const COLORS = ["bg-sky-700", "bg-violet-700", "bg-emerald-700", "bg-amber-700", "bg-rose-700", "bg-teal-700"];

/** The same project always gets the same colour, whatever it is renamed to. */
export function projectColor(path: string | undefined): string {
  const name = path ? baseName(path) : "Home";
  const sum = Array.from(name).reduce((total, letter) => total + (letter.codePointAt(0) ?? 0), 0);
  return COLORS[sum % COLORS.length];
}
