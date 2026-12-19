import { X } from "lucide-react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { useEscape } from "../../lib/useEscape";

export const BUTTON = "rounded-md border border-border px-3 py-1.5 text-sm hover:bg-hover disabled:opacity-50";

const stay = (): void => {};

interface Props {
  title: string;
  onClose: () => void;
  /** Nothing closes the window while this is set. */
  locked?: boolean;
  children: ReactNode;
}

/** A window over the app. A click outside leaves it, so what was typed is not lost by accident. */
export function Modal({ title, onClose, locked = false, children }: Props) {
  useEscape(locked ? stay : onClose);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div role="dialog" aria-modal="true" aria-label={title} className="flex max-h-full w-[32rem] max-w-full flex-col gap-3 overflow-y-auto rounded-2xl border border-border bg-bg p-4 shadow-2xl">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-medium">{title}</h2>
          <button type="button" className="icon-button disabled:opacity-50" aria-label="Close" disabled={locked} onClick={onClose}>
            <X size={16} aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
