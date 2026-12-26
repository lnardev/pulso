import { useId } from "react";

/** The mark of the app icon, in one faint colour of the theme, behind an empty area. */
export function Watermark() {
  const prompt = useId();

  return (
    <svg data-watermark aria-hidden="true" viewBox="264 182 496 660" className="mb-6 h-56 max-h-[40%] shrink text-fg opacity-[0.07]">
      {/* The prompt is cut out of the slab, so whatever is behind shows through it. */}
      <mask id={prompt} maskUnits="userSpaceOnUse" x="264" y="182" width="496" height="660">
        <rect x="264" y="182" width="496" height="660" fill="#fff" />
        <path d="M416 360 L490 416 L416 472 M548 472 H632" fill="none" stroke="#000" strokeWidth="50" strokeLinecap="round" strokeLinejoin="round" />
      </mask>
      <g mask={`url(#${prompt})`}>
        <path d="M-40 -330 H100 A75 75 0 0 1 175 -255 V195 A135 135 0 0 1 40 330 H-100 A75 75 0 0 1 -175 255 V-195 A135 135 0 0 1 -40 -330 Z" fill="currentColor" transform="translate(512 512) skewX(-12.5)" />
      </g>
    </svg>
  );
}
