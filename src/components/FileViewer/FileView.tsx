import { lazy, Suspense, useEffect, useState } from "react";
import { imageType } from "../../lib/images";
import { type FileText, fsReadFile } from "../../lib/tauri";
import { formatSize, linesOf } from "../../lib/text";
import { type FileTab, useAppStore } from "../../store/useAppStore";
import { CodeView, type Position } from "./CodeView";
import { FileEditor } from "./FileEditor";
import { ImageView } from "./ImageView";
import { OpenFile } from "./OpenFile";

const MarkdownPreview = lazy(() => import("./MarkdownPreview").then((module) => ({ default: module.MarkdownPreview })));

/** The content of the file, read again when the window gets the focus back. */
function useFileText(path: string): { content: FileText | null; error: string | null; reload: () => void } {
  const [found, setFound] = useState<{ content: FileText | null; error: string | null }>({ content: null, error: null });
  const [round, setRound] = useState(0);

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
  }, [path, round]);

  return { ...found, reload: () => setRound((count) => count + 1) };
}

const isMarkdown = (path: string): boolean => /\.mdx?$/i.test(path);

/** A file in the centre pane: a picture, its code, or the rendered page of a markdown file. */
export function FileView({ file }: { file: FileTab }) {
  return imageType(file.path) ? <ImageView path={file.path} /> : <TextView key={file.path} file={file} />;
}

function TextView({ file }: { file: FileTab }) {
  const { content, error, reload } = useFileText(file.path);
  const [position, setPosition] = useState<Position>({ line: 1, column: 1 });
  const setFileSource = useAppStore((state) => state.setFileSource);
  // A file left with typed text that is not saved comes back in its editor.
  const [editing, setEditing] = useState(() => file.path in useAppStore.getState().drafts);
  // Whether editing took a markdown file from its rendered page to its source.
  const [flipped, setFlipped] = useState(false);
  const preview = isMarkdown(file.path) && !file.source && !editing;
  const edit = (): void => {
    // A markdown file is edited as it is written.
    const toSource = isMarkdown(file.path) && !file.source;
    if (toSource) setFileSource(file.path, true);
    setFlipped(toSource);
    setEditing(true);
  };
  const done = (): void => {
    if (flipped) setFileSource(file.path, false);
    setFlipped(false);
    setEditing(false);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ViewBar file={file} content={content} position={preview ? null : position} onEdit={editing ? undefined : edit} />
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
      {content && !preview && !editing && <CodeView text={content.text} path={file.path} onPoint={setPosition} />}
      {content && editing && <FileEditor path={file.path} disk={content} reload={reload} onPoint={setPosition} onDone={done} />}
    </div>
  );
}

/** What is known about the file, and what can be done with it; `position` is `null` in a preview. */
function ViewBar({ file, content, position, onEdit }: { file: FileTab; content: FileText | null; position: Position | null; onEdit?: () => void }) {
  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-border px-3 py-1 text-xs text-muted">
      {content && <Measures content={content} />}
      <div className="ml-auto flex min-w-0 items-center gap-3">
        {content && position && (
          <span className="shrink-0">
            Ln {position.line}, Col {position.column}
          </span>
        )}
        {isMarkdown(file.path) && onEdit && <ModeToggle file={file} />}
        {content?.editable && onEdit && (
          <button type="button" className="shrink-0 rounded-full border border-border px-3 py-0.5 hover:text-fg" onClick={onEdit}>
            Edit
          </button>
        )}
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
