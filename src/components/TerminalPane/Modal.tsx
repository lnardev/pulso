import { X } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useEscape } from "../../lib/useEscape";

export const BUTTON = "rounded-md border border-border px-3 py-1.5 text-sm hover:bg-hover disabled:opacity-50";

const stay = (): void => {};

interface Props {
  title: string;
  onClose: () => void;
  /** Nothing closes the window while this is set. */
  locked?: boolean;
  /** Room for columns side by side. */
  wide?: boolean;
  children: ReactNode;
}

/** Takes the keyboard from whatever is behind, unless something inside already has it. */
function useKeyboard() {
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    if (!dialog.current || dialog.current.contains(before)) return;
    dialog.current.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);
  return dialog;
}

/** A window over the app. A click outside leaves it, so what was typed is not lost by accident. */
export function Modal({ title, onClose, locked = false, wide = false, children }: Props) {
  useEscape(locked ? stay : onClose);
  const dialog = useKeyboard();

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`outline-none flex max-h-full ${wide ? "w-[56rem]" : "w-[32rem]"} max-w-full flex-col gap-3 overflow-y-auto rounded-2xl border border-border bg-bg p-4 shadow-2xl`}>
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
