import { useId } from "react";

/** The mark of the app icon, in one faint colour of the theme, behind an empty area. */
export function Watermark() {
  const prompt = useId();

  return (
    <svg data-watermark aria-hidden="true" viewBox="136 96 240 320" className="mb-6 h-56 max-h-[40%] shrink text-fg opacity-[0.07]">
      {/* The prompt is cut out of the slab, so whatever is behind shows through it. */}
      <mask id={prompt} maskUnits="userSpaceOnUse" x="136" y="96" width="240" height="320">
        <rect x="136" y="96" width="240" height="320" fill="#fff" />
        <path d="M214 176 L246 202 L214 228 M268 228 H306" fill="none" stroke="#000" strokeWidth="24" strokeLinecap="round" strokeLinejoin="round" />
      </mask>
      <g mask={`url(#${prompt})`}>
        <rect x="176" y="104" width="160" height="304" rx="52" fill="currentColor" transform="translate(256 256) skewX(-11) translate(-256 -256)" />
      </g>
    </svg>
  );
}
