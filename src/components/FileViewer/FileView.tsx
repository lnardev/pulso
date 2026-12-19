import { ExternalLink } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { EDITORS } from "../../lib/editors";
import { type FileText, fsReadFile } from "../../lib/tauri";
import { formatSize, linesOf } from "../../lib/text";
import { useOpenInIde } from "../../lib/useOpenInIde";
import { type FileTab, useAppStore } from "../../store/useAppStore";
import { CodeView, type Position } from "./CodeView";

const MarkdownPreview = lazy(() => import("./MarkdownPreview").then((module) => ({ default: module.MarkdownPreview })));

/** The content of the file, read again when the window gets the focus back. */
function useFileText(path: string): { content: FileText | null; error: string | null } {
  const [found, setFound] = useState<{ content: FileText | null; error: string | null }>({ content: null, error: null });

  useEffect(() => {
    let current = true;
    const read = (): void => {
      fsReadFile(path)
        .then((content) => {
          if (current) setFound({ content, error: null });
        })
        .catch((failure: unknown) => {
          if (current) setFound({ content: null, error: String(failure) });
        });
    };
    read();
    window.addEventListener("focus", read);
    return () => {
      current = false;
      window.removeEventListener("focus", read);
    };
  }, [path]);

  return found;
}

const isMarkdown = (path: string): boolean => /\.mdx?$/i.test(path);

/** A file in the centre pane: its code, or the rendered page of a markdown file. */
export function FileView({ file }: { file: FileTab }) {
  const { content, error } = useFileText(file.path);
  const [position, setPosition] = useState<Position>({ line: 1, column: 1 });
  const preview = isMarkdown(file.path) && !file.source;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ViewBar file={file} content={content} position={preview ? null : position} />
      {error && (
        <p role="alert" className="select-text break-words px-3 py-3 text-sm text-red-400">
          {error}
        </p>
      )}
      {content && preview && (
        <Suspense fallback={null}>
          <MarkdownPreview text={content.text} />
        </Suspense>
      )}
      {content && !preview && <CodeView text={content.text} path={file.path} onPoint={setPosition} />}
    </div>
  );
}

/** What is known about the file, and what can be done with it; `position` is `null` in a preview. */
function ViewBar({ file, content, position }: { file: FileTab; content: FileText | null; position: Position | null }) {
  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-border px-3 py-1 text-xs text-muted">
      {content && <Measures content={content} />}
      <div className="ml-auto flex min-w-0 items-center gap-3">
        {content && position && (
          <span className="shrink-0">
            Ln {position.line}, Col {position.column}
          </span>
        )}
        {isMarkdown(file.path) && <ModeToggle file={file} />}
        <OpenFile path={file.path} />
      </div>
    </div>
  );
}

function Measures({ content }: { content: FileText }) {
  const count = linesOf(content.text).length;

  return (
    <>
      <span className="shrink-0">{formatSize(content.size)}</span>
      <span className="shrink-0">{count === 1 ? "1 line" : `${count} lines`}</span>
    </>
  );
}

function ModeToggle({ file }: { file: FileTab }) {
  const setFileSource = useAppStore((state) => state.setFileSource);

  return (
    <div role="group" aria-label="View" className="flex shrink-0 rounded-full border border-border p-0.5">
      {[false, true].map((source) => (
        <button
          key={String(source)}
          type="button"
          aria-pressed={file.source === source}
          className={`rounded-full px-3 py-0.5 ${file.source === source ? "bg-hover text-fg" : "hover:text-fg"}`}
          onClick={() => setFileSource(file.path, source)}
        >
          {source ? "Source" : "Preview"}
        </button>
      ))}
    </div>
  );
}

function OpenFile({ path }: { path: string }) {
  const { editor, error, open } = useOpenInIde();
  const label = `Open file in ${EDITORS[editor]}`;

  return (
    <>
      {error && (
        <span role="alert" title={error} className="truncate text-red-400">
          {error}
        </span>
      )}
      <button type="button" className="icon-button" aria-label={label} title={label} onClick={() => void open(path)}>
        <ExternalLink size={14} aria-hidden />
      </button>
    </>
  );
}
