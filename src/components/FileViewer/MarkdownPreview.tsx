import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

/** Nothing in a file may take the window elsewhere or load anything: links and images are only named. */
const NAMED_ONLY: Components = {
  a: ({ href, children }) => (
    <span className="text-accent underline" title={href}>
      {children}
    </span>
  ),
  img: ({ alt }) => <span className="text-muted">[image: {alt}]</span>,
};

export function MarkdownPreview({ text }: { text: string }) {
  return (
    <div className="min-h-0 flex-1 select-text overflow-auto px-6 py-4">
      <div className="markdown mx-auto max-w-3xl">
        <Markdown remarkPlugins={[remarkGfm]} components={NAMED_ONLY} skipHtml>
          {text}
        </Markdown>
      </div>
    </div>
  );
}
