import { Fragment, useMemo, useState } from "react";
import { changeIds, type DiffLine, type DiffLineKind, inlineChanges, selectionOf, splitAt } from "../../../lib/changes";
import type { Coloring, Token } from "../../../lib/highlight";
import { type Paint, useColoring } from "../../../lib/useColoring";

/** Until the colours are ready, the app's own. */
const PLAIN: Record<DiffLineKind, string> = {
  add: "bg-green-950 text-green-300",
  del: "bg-red-950 text-red-300",
  hunk: "bg-[#388bfd1a] text-muted",
  context: "",
  meta: "text-muted",
};

/** Translucent, to sit on any highlight theme's background. */
const TINTED: Record<DiffLineKind, string> = {
  add: "bg-[#2ea0432e]",
  del: "bg-[#f851492e]",
  hunk: "bg-[#388bfd1a] opacity-80",
  context: "",
  meta: "opacity-60",
};

/** The columns of line numbers, a shade deeper than the line they belong to. */
const GUTTER: Record<DiffLineKind, string> = {
  add: "bg-[#2ea04340]",
  del: "bg-[#f8514940]",
  hunk: "",
  context: "bg-[#8b949e1a]",
  meta: "",
};

/** What changed inside a line, deeper still. */
const CHANGED: Record<"add" | "del", string> = { add: "bg-[#2ea04366]", del: "bg-[#f8514966]" };

// Loaded when first needed, so the highlighter does not slow down the start.
const paintDiff: Paint<readonly DiffLine[], Coloring> = async (lines, path, theme, light) =>
  (await import("../../../lib/highlight")).colorDiff(lines, path, theme, light);

const CODE_KINDS: ReadonlySet<DiffLineKind> = new Set(["add", "del", "context"]);

const LineNumber = ({ no, tint }: { no: number | null; tint: string }) => (
  <span aria-hidden className={`w-12 shrink-0 select-none pr-2 text-right text-muted ${tint}`}>
    {no}
  </span>
);

/** Which changed lines are left out of the commit, and what to do when some are ticked or unticked. */
export interface Picking {
  skipped: ReadonlySet<number>;
  onToggle: (ids: number[]) => void;
}

/** What is done with a comment on a line: it answers why it could not be sent, or `null`. */
export type OnComment = (line: DiffLine, text: string) => Promise<string | null>;

const commentLabel = (line: DiffLine): string => {
  if (line.kind === "add") return `Comment on added line ${line.newNo}`;
  return line.kind === "del" ? `Comment on removed line ${line.oldNo}` : `Comment on line ${line.newNo}`;
};

/** Tells each line from the others of its diff by what it says and how many equal ones come before, not by its number, which moves when lines are added above it. */
function lineIds(lines: readonly DiffLine[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const same = `${line.kind}\0${line.text}`;
    const before = seen.get(same) ?? 0;
    seen.set(same, before + 1);
    return `${same}\0${before}`;
  });
}

/** The box under a line to write what is to be said about it. */
function CommentBox({ line, text, setText, onComment, onClose }: { line: DiffLine; text: string; setText: (text: string) => void; onComment: OnComment; onClose: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async (): Promise<void> => {
    if (!text.trim() || busy) return;
    setBusy(true);
    const failure = await onComment(line, text.trim());
    setBusy(false);
    if (failure === null) onClose();
    else setError(failure);
  };

  return (
    <div className="sticky left-0 my-1 ml-8 w-80 max-w-[90%] whitespace-normal rounded-lg border border-border bg-surface p-2 font-sans text-sm text-fg">
      <textarea
        autoFocus
        aria-label="Comment"
        placeholder="Leave a comment"
        rows={3}
        value={text}
        className="w-full resize-none bg-transparent outline-none placeholder:text-muted"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
          else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            void send();
          }
        }}
      />
      {error && (
        <p role="alert" className="break-words pb-1 text-xs text-red-400">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2 text-xs">
        <button type="button" className="rounded-full px-3 py-1 text-muted hover:text-fg" onClick={onClose}>
          Cancel
        </button>
        <button type="button" disabled={!text.trim() || busy} className="rounded-full bg-accent px-3 py-1 text-white disabled:opacity-40" onClick={() => void send()}>
          Comment
        </button>
      </div>
    </div>
  );
}

/** The box before the numbers: it ticks a changed line, or all of a hunk. */
function PickBox({ label, ids, picking }: { label: string; ids: number[]; picking: Picking }) {
  const left = new Set(ids.filter((id) => picking.skipped.has(id)).map(String));
  const state = selectionOf(ids.map(String), left);
  return (
    <span className="flex w-8 shrink-0 items-center justify-center">
      <input
        type="checkbox"
        aria-label={label}
        checked={state === "all"}
        ref={(box) => {
          if (box) box.indeterminate = state === "some";
        }}
        onChange={() => picking.onToggle(ids)}
      />
    </span>
  );
}

interface LineProps {
  line: DiffLine;
  /** The box that takes this line in or out of a commit, if lines are being chosen. */
  pick?: { label: string; ids: number[]; picking: Picking };
  /** Whether lines are being chosen, so that the rows without a box still line up. */
  choosing: boolean;
  /** The button that opens a comment on this line, if lines can be commented. */
  comment?: { label: string; open: () => void };
  /** Whether lines can be commented, so that the rows without a button still line up. */
  commenting: boolean;
  tokens: Token[] | null;
  style: string;
  /** The characters of the line that differ from the one it replaces. */
  range: [number, number] | null;
}

function Line({ line, pick, choosing, comment, commenting, tokens, style, range }: LineProps) {
  const code = CODE_KINDS.has(line.kind);
  const body = code ? line.text.slice(1) : line.text;
  const tint = GUTTER[line.kind];
  const deeper = line.kind === "add" || line.kind === "del" ? CHANGED[line.kind] : "";

  return (
    <div data-line={line.kind} className={`group flex ${style}`}>
      {commenting && (
        <span className="flex w-5 shrink-0 items-center justify-center">
          {comment && (
            <button type="button" aria-label={comment.label} title={comment.label} className="size-4 select-none rounded bg-accent leading-none text-white opacity-0 focus:opacity-100 group-hover:opacity-100" onClick={comment.open}>
              +
            </button>
          )}
        </span>
      )}
      {pick ? <PickBox {...pick} /> : choosing && <span aria-hidden className="w-8 shrink-0" />}
      {/* Numbers and marker are columns of their own, left out of a copy. */}
      <LineNumber no={line.oldNo} tint={tint} />
      <LineNumber no={line.newNo} tint={tint} />
      <span aria-hidden className="w-6 shrink-0 select-none text-center opacity-70">
        {code ? line.text.charAt(0) : ""}
      </span>
      <span className="pr-3">
        {splitAt(tokens && code ? tokens : [{ content: body || " " }], code ? range : null).map((piece, index) => (
          <span key={index} className={piece.changed ? deeper : undefined} style={piece.color ? { color: piece.color } : undefined}>
            {piece.content}
          </span>
        ))}
      </span>
    </div>
  );
}

/** The lines of a diff of `path`, coloured with the highlight theme. */
export function DiffCode({ lines, path, picking, onComment }: { lines: readonly DiffLine[]; path: string; picking?: Picking; onComment?: OnComment }) {
  // `lines` must keep its identity between renders, or it is coloured again each time.
  const coloring = useColoring(paintDiff, lines, path);
  const styles = coloring ? TINTED : PLAIN;
  const ranges = useMemo(() => inlineChanges(lines), [lines]);
  const { ids, hunks } = useMemo(() => changeIds(lines), [lines]);
  // The line under which the box is open, and what was typed in it; they outlive a new reading of the diff while the line is still there.
  const [draft, setDraft] = useState<{ id: string; text: string } | null>(null);
  const names = useMemo(() => lineIds(lines), [lines]);
  const open = draft ? names.indexOf(draft.id) : -1;
  const commentOf = (line: DiffLine, index: number): LineProps["comment"] =>
    onComment && CODE_KINDS.has(line.kind) ? { label: commentLabel(line), open: () => setDraft({ id: names[index], text: draft?.id === names[index] ? draft.text : "" }) } : undefined;
  const pickOf = (line: DiffLine, index: number): LineProps["pick"] => {
    if (!picking) return undefined;
    const id = ids[index];
    if (id !== null) return { label: `Include ${line.kind === "add" ? `added line ${line.newNo}` : `removed line ${line.oldNo}`}`, ids: [id], picking };
    const inHunk = hunks.get(index);
    return inHunk && inHunk.length > 0 ? { label: `Include hunk ${line.text.replace(/^(@@[^@]*@@).*/, "$1")}`, ids: inHunk, picking } : undefined;
  };

  return (
    <pre className="w-max min-w-full select-text font-mono code-text" style={coloring ? { background: coloring.background, color: coloring.foreground } : undefined}>
      {lines.map((line, index) => (
        <Fragment key={index}>
          <Line
            line={line}
            pick={pickOf(line, index)}
            choosing={picking !== undefined}
            comment={commentOf(line, index)}
            commenting={onComment !== undefined}
            tokens={coloring?.lines[index] ?? null}
            style={styles[line.kind]}
            range={ranges.get(index) ?? null}
          />
          {onComment && draft && open === index && (
            <CommentBox line={line} text={draft.text} setText={(text) => setDraft({ id: draft.id, text })} onComment={onComment} onClose={() => setDraft(null)} />
          )}
        </Fragment>
      ))}
    </pre>
  );
}
