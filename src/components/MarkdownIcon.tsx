/** The `M↓` mark of Markdown files; lucide has none. */
export function MarkdownIcon({ size = 24, className, "aria-hidden": hidden }: { size?: number; className?: string; "aria-hidden"?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden={hidden}>
      <path d="M2 17V7l4.5 5L11 7v10" />
      <path d="M18 7v10" />
      <path d="m14.5 13.5 3.5 3.5 3.5-3.5" />
    </svg>
  );
}
