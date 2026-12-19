import { Minus, Plus } from "lucide-react";
import type { ReactNode } from "react";

export const BUTTON = "rounded-md border border-border px-3 py-1.5 text-sm text-fg hover:bg-hover disabled:opacity-50";
export const FIELD = "w-56 max-w-full rounded-md border border-border bg-bg px-2 py-1.5 text-sm text-fg";

export function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="mb-6">
      <h3 className="mb-2 text-sm font-medium text-fg">{title}</h3>
      {hint && <p className="-mt-1 mb-2 text-xs text-muted">{hint}</p>}
      <div className="divide-y divide-border rounded-xl border border-border bg-surface">{children}</div>
    </section>
  );
}

/** A setting's name and explanation, with its control at the side. */
export function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0 max-w-md">
        <p className="text-sm text-fg">{label}</p>
        {hint && <p className="text-xs text-muted">{hint}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

interface StepperProps {
  /** Names the two buttons, as in "Increase font size". */
  name: string;
  value: number;
  limits: { min: number; max: number; step: number };
  suffix?: string;
  onChange: (value: number) => void;
}

export function Stepper({ name, value, limits, suffix = "", onChange }: StepperProps) {
  return (
    <div className="flex items-center rounded-md border border-border">
      <button type="button" className="icon-button disabled:opacity-40" aria-label={`Decrease ${name}`} disabled={value <= limits.min} onClick={() => onChange(value - limits.step)}>
        <Minus size={14} aria-hidden />
      </button>
      <span className="w-14 text-center text-sm tabular-nums text-fg">
        {value}
        {suffix}
      </span>
      <button type="button" className="icon-button disabled:opacity-40" aria-label={`Increase ${name}`} disabled={value >= limits.max} onClick={() => onChange(value + limits.step)}>
        <Plus size={14} aria-hidden />
      </button>
    </div>
  );
}
