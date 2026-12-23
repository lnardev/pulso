import { CornerDownLeft, X } from "lucide-react";
import { Fragment, type MouseEvent, useMemo, useState } from "react";
import { changeIds, type DiffLine, type DiffLineKind, inlineChanges, selectionOf, splitAt } from "../../../lib/changes";
import type { Token } from "../../../lib/highlight";
import { colorDiff } from "../../../lib/highlightClient";
import { useColoring } from "../../../lib/useColoring";

/** Only the added and removed lines are tinted; the rest stays on the colours of the window. Translucent, to sit over any of them. */
const TINTED: Record<DiffLineKind, string> = {
  add: "bg-[#2ea0432e]",
  del: "bg-[#f851492e]",
  hunk: "text-muted",
  context: "",
  meta: "text-muted",
};

/** The columns of line numbers, a shade deeper than the line they belong to. */
const GUTTER: Record<DiffLineKind, string> = {
  add: "bg-[#2ea04340]",
  del: "bg-[#f8514940]",
  hunk: "",
  context: "",
  meta: "",
};

/** What changed inside a line, deeper still. */
const CHANGED: Record<"add" | "del", string> = { add: "bg-[#2ea04366]", del: "bg-[#f8514966]" };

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
    <div className="sticky left-0 my-0.5 ml-8 w-96 max-w-[90%] whitespace-normal font-sans text-sm text-fg">
      <div className="flex items-center gap-1 rounded-md border border-border bg-surface py-0.5 pl-2 pr-1">
        <input
          autoFocus
          aria-label="Comment"
          placeholder="Comment for the terminal"
          value={text}
          className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") onClose();
            else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <button type="button" aria-label="Comment" title="Send to the terminal (Enter)" disabled={!text.trim() || busy} className="icon-button disabled:opacity-40" onClick={() => void send()}>
          <CornerDownLeft size={14} aria-hidden />
        </button>
        <button type="button" aria-label="Cancel" title="Close (Esc)" className="icon-button" onClick={onClose}>
          <X size={14} aria-hidden />
        </button>
      </div>
      {error && (
        <p role="alert" className="break-words py-0.5 text-xs text-red-400">
          {error}
        </p>
      )}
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

/** Changed lines that follow one another, taken in or out of a commit together. */
interface Block {
  ids: number[];
  /** The index of its first line, which tells it from the other blocks. */
  start: number;
  label: string;
}

/** The block each line belongs to, by the index of the line; a line on its own has its checkbox and needs none. */
function blocksOf(lines: readonly DiffLine[], ids: readonly (number | null)[]): Map<number, Block> {
  const blocks = new Map<number, Block>();
  let run: number[] = [];
  for (let index = 0; index <= lines.length; index++) {
    if (ids[index] !== null && ids[index] !== undefined) {
      run.push(index);
      continue;
    }
    if (run.length > 1) {
      const first = lines[run[0]];
      const from = first.kind === "add" ? `added line ${first.newNo}` : `removed line ${first.oldNo}`;
      const block = { ids: run.map((at) => ids[at] as number), start: run[0], label: `Include ${run.length} lines from ${from}` };
      for (const at of run) blocks.set(at, block);
    }
    run = [];
  }
  return blocks;
}

const PRESSED = { all: true, some: "mixed", none: false } as const;
const BAR = { all: "bg-accent", some: "bg-accent/50", none: "bg-border" } as const;

interface HandleProps {
  block: Block;
  /** Whether this is the row that stands for the block to the keyboard and to screen readers. */
  first: boolean;
  picking: Picking;
  lit: boolean;
  onHover: (start: number | null) => void;
}

/** The strip beside a block: a click on any of its rows takes the whole of it in or out. */
function BlockHandle({ block, first, picking, lit, onHover }: HandleProps) {
  const state = selectionOf(block.ids.map(String), new Set(block.ids.filter((id) => picking.skipped.has(id)).map(String)));
  return (
    <button
      type="button"
      data-block
      tabIndex={first ? undefined : -1}
      aria-hidden={first ? undefined : true}
      aria-label={first ? block.label : undefined}
      aria-pressed={first ? PRESSED[state] : undefined}
      title={block.label}
      className={`w-2.5 shrink-0 cursor-pointer select-none ${BAR[state]} ${lit ? "opacity-100" : "opacity-60"}`}
      onMouseEnter={() => onHover(block.start)}
      onMouseLeave={() => onHover(null)}
      onClick={() => picking.onToggle(block.ids)}
    />
  );
}

interface LineProps {
  line: DiffLine;
  /** The strip of the block this line is in, if it is in one. */
  handle?: HandleProps;
  /** The box that takes this line in or out of a commit, if lines are being chosen. */
  pick?: { label: string; ids: number[]; picking: Picking };
  /** Whether lines are being chosen, so that the rows without a box still line up. */
  choosing: boolean;
  /** Opens a comment on this line, if it can be commented. */
  onComment?: () => void;
  tokens: Token[] | null;
  style: string;
  /** The characters of the line that differ from the one it replaces. */
  range: [number, number] | null;
}

function Line({ line, handle, pick, choosing, onComment, tokens, style, range }: LineProps) {
  const code = CODE_KINDS.has(line.kind);
  const body = code ? line.text.slice(1) : line.text;
  const tint = GUTTER[line.kind];
  const deeper = line.kind === "add" || line.kind === "del" ? CHANGED[line.kind] : "";

  // With text selected the usual menu stays, to copy it.
  const ask = (event: MouseEvent): void => {
    if (window.getSelection()?.toString()) return;
    event.preventDefault();
    onComment?.();
  };

  return (
    <div data-line={line.kind} className={`flex ${style}`} onContextMenu={onComment && ask}>
      {handle ? <BlockHandle {...handle} /> : choosing && <span aria-hidden className="w-2.5 shrink-0" />}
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

/** The lines of a diff of `path`, on the colours of the window, its words coloured by the highlight theme. */
export function DiffCode({ lines, path, picking, onComment }: { lines: readonly DiffLine[]; path: string; picking?: Picking; onComment?: OnComment }) {
  // `lines` must keep its identity between renders, or it is coloured again each time.
  const coloring = useColoring(colorDiff, lines, path);
  const ranges = useMemo(() => inlineChanges(lines), [lines]);
  const { ids, hunks } = useMemo(() => changeIds(lines), [lines]);
  // The line under which the box is open, and what was typed in it; they outlive a new reading of the diff while the line is still there.
  const [draft, setDraft] = useState<{ id: string; text: string } | null>(null);
  const names = useMemo(() => lineIds(lines), [lines]);
  const blocks = useMemo(() => blocksOf(lines, ids), [lines, ids]);
  const [hovered, setHovered] = useState<number | null>(null);
  const open = draft ? names.indexOf(draft.id) : -1;
  const commentOf = (line: DiffLine, index: number): LineProps["onComment"] =>
    onComment && CODE_KINDS.has(line.kind) ? () => setDraft({ id: names[index], text: draft?.id === names[index] ? draft.text : "" }) : undefined;
  const pickOf = (line: DiffLine, index: number): LineProps["pick"] => {
    if (!picking) return undefined;
    const id = ids[index];
    if (id !== null) return { label: `Include ${line.kind === "add" ? `added line ${line.newNo}` : `removed line ${line.oldNo}`}`, ids: [id], picking };
    const inHunk = hunks.get(index);
    return inHunk && inHunk.length > 0 ? { label: `Include hunk ${line.text.replace(/^(@@[^@]*@@).*/, "$1")}`, ids: inHunk, picking } : undefined;
  };

  const handleOf = (index: number): LineProps["handle"] => {
    const block = blocks.get(index);
    return picking && block ? { block, picking, first: block.start === index, lit: hovered === block.start, onHover: setHovered } : undefined;
  };

  return (
    <pre className="w-max min-w-full select-text bg-bg font-mono code-text text-fg">
      {lines.map((line, index) => (
        <Fragment key={index}>
          <Line
            line={line}
            handle={handleOf(index)}
            pick={pickOf(line, index)}
            choosing={picking !== undefined}
            onComment={commentOf(line, index)}
            tokens={coloring?.lines[index] ?? null}
            style={TINTED[line.kind]}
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
