import { CircleDot, GitPullRequest, type LucideIcon, RefreshCw } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { since } from "../../lib/changes";
import { type Checks, issueList, issueOpenPage, type ListedIssue, type ListedRequest, type Provider, prList, prOpenPage, type Review } from "../../lib/tauri";
import { NOUN } from "../SidebarRight/PullRequest/words";
import { CHECK_LOOKS, Pill, PILL_COLORS } from "./Pill";

type Section = "requests" | "issues";

const CHECK_NAMES: Record<Checks, string> = { passing: "Passing", failing: "Failing", pending: "Pending" };
const REVIEWS: Record<Review, string> = { approved: "Approved", changesRequested: "Changes requested", required: "Review required" };
const REVIEW_COLORS: Record<Review, string> = { approved: "text-green-400", changesRequested: "text-red-400", required: "text-muted" };

/** A row of the list, whether it is a request or an issue. */
interface Item {
  number: number;
  title: string;
  author: string;
  updatedAt: string;
  /** What stands between a request and its merge. */
  merge: ReactNode;
  /** The checks of a request, or the state of an issue. */
  state: ReactNode;
}

function requestItem(request: ListedRequest): Item {
  const { number, title, author, updatedAt, draft, conflicts, review, checks } = request;
  return {
    number,
    title,
    author,
    updatedAt,
    merge: (draft || conflicts || review) && (
      <>
        {draft && <span className="text-muted">Draft</span>}
        {conflicts && <span className="text-red-400">Conflicts</span>}
        {review && <span className={REVIEW_COLORS[review]}>{REVIEWS[review]}</span>}
      </>
    ),
    state: checks && <Pill label={CHECK_NAMES[checks]} {...CHECK_LOOKS[checks]} />,
  };
}

const issueItem = ({ number, title, author, updatedAt }: ListedIssue): Item => ({
  number,
  title,
  author,
  updatedAt,
  merge: null,
  state: <Pill label="Open" Icon={CircleDot} color={PILL_COLORS.green} />,
});

/** Lower case and without accents, so that neither keeps a row from being found. */
const folded = (text: string): string => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Looks only at what a row shows, so that no result is left unexplained. */
function matches({ number, title, author }: Item, query: string): boolean {
  const wanted = folded(query.trim());
  return [`#${number}`, title, author].some((text) => folded(text).includes(wanted));
}

interface Listing {
  provider: Provider;
  items: Item[];
  more: boolean;
}

async function readListing(section: Section, root: string): Promise<Listing> {
  if (section === "requests") {
    const { provider, requests, more } = await prList(root);
    return { provider, items: requests.map(requestItem), more };
  }
  const { provider, issues, more } = await issueList(root);
  return { provider, items: issues.map(issueItem), more };
}

interface Read {
  key: string;
  listing: Listing | null;
  error: string | null;
}

/** The open ones of a section; `null` while they are being read. */
function useListing(section: Section, root: string, version: number): Read | null {
  const key = `${section}\n${root}\n${version}`;
  const [read, setRead] = useState<Read | null>(null);

  useEffect(() => {
    let current = true;
    readListing(section, root)
      .then((listing) => current && setRead({ key, listing, error: null }))
      .catch((failure: unknown) => current && setRead({ key, listing: null, error: String(failure) }));
    return () => {
      current = false;
    };
  }, [section, root, key]);

  return read?.key === key ? read : null;
}

const ICONS: Record<Section, LucideIcon> = { requests: GitPullRequest, issues: CircleDot };

function Row({ item, Icon, onOpen }: { item: Item; Icon: LucideIcon; onOpen: (number: number) => void }) {
  return (
    <li className="border-b border-border">
      <button type="button" className="flex w-full flex-col gap-1 px-3 py-2 text-left hover:bg-hover" onClick={() => onOpen(item.number)}>
        <span className="flex w-full items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-border px-1.5 py-0.5 text-xs">
            <Icon size={12} className="text-accent" aria-hidden />#{item.number}
          </span>
          {item.state}
        </span>
        <span className="break-words text-sm font-medium">{item.title}</span>
        <span className="flex flex-wrap gap-x-2 text-xs text-muted">
          {item.author && <span>{item.author}</span>}
          {item.updatedAt && <span>{since(Date.parse(item.updatedAt) / 1000)}</span>}
          {item.merge}
        </span>
      </button>
    </li>
  );
}

function Rows({ section, items, onOpen }: { section: Section; items: Item[]; onOpen: (number: number) => void }) {
  return (
    <ul>
      {items.map((item) => (
        <Row key={item.number} item={item} Icon={ICONS[section]} onOpen={onOpen} />
      ))}
    </ul>
  );
}

interface BarProps {
  section: Section;
  provider: Provider;
  query: string;
  onSearch: (query: string) => void;
  onSelect: (section: Section) => void;
  onRefresh: () => void;
}

function SearchBox({ query, onSearch }: Pick<BarProps, "query" | "onSearch">) {
  return (
    <input
      type="search"
      aria-label="Search"
      placeholder="Search"
      spellCheck={false}
      autoCapitalize="off"
      autoCorrect="off"
      className="ml-auto min-w-0 max-w-64 flex-1 rounded-md border border-border bg-transparent px-2 py-1 text-xs outline-none focus:border-accent"
      value={query}
      onChange={(event) => onSearch(event.target.value)}
    />
  );
}

function SectionBar({ section, provider, query, onSearch, onSelect, onRefresh }: BarProps) {
  const labels: Record<Section, string> = { requests: provider === "gitlab" ? "MRs" : "PRs", issues: "Issues" };
  return (
    <div className="flex shrink-0 items-center gap-4 border-b border-border px-3 text-sm">
      <div role="tablist" className="flex gap-4">
        {(["requests", "issues"] as const).map((of) => (
          <button
            key={of}
            type="button"
            role="tab"
            aria-selected={section === of}
            className={`border-b-2 px-1 py-2 ${section === of ? "border-fg text-fg" : "border-transparent text-muted"}`}
            onClick={() => onSelect(of)}
          >
            {labels[of]}
          </button>
        ))}
      </div>
      <SearchBox query={query} onSearch={onSearch} />
      <button type="button" className="icon-button" aria-label="Refresh" title="Refresh" onClick={onRefresh}>
        <RefreshCw size={14} aria-hidden />
      </button>
    </div>
  );
}

interface ListedProps {
  section: Section;
  query: string;
  read: Read | null;
  /** Why a page could not be opened. */
  failed: string | null;
  onOpen: (number: number) => void;
}

function Listed({ section, query, read, failed, onOpen }: ListedProps) {
  const listing = read?.listing;
  const nouns = section === "issues" ? "issues" : `${NOUN[listing?.provider ?? "github"]}s`;
  const error = failed ?? read?.error;
  const found = listing?.items.filter((item) => matches(item, query)) ?? [];
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {error && (
        <p role="alert" className="select-text break-words px-3 py-2 text-xs text-red-400">
          {error}
        </p>
      )}
      {!read && <p className="px-3 py-2 text-xs text-muted">Loading…</p>}
      {listing && listing.items.length === 0 && <p className="px-3 py-4 text-center text-sm text-muted">No open {nouns}</p>}
      {listing && listing.items.length > 0 && found.length === 0 && <p className="px-3 py-4 text-center text-sm text-muted">No {nouns} match</p>}
      {found.length > 0 && <Rows section={section} items={found} onOpen={onOpen} />}
      {listing?.more && <p className="px-3 py-2 text-xs text-muted">Only the first {listing.items.length} are shown</p>}
    </div>
  );
}

/** The open pull requests and issues of a repository, one list at a time. */
export function HostingView({ root }: { root: string }) {
  const [section, setSection] = useState<Section>("requests");
  const [version, setVersion] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const read = useListing(section, root, version);

  const open = (number: number): void => {
    setFailed(null);
    const opening = section === "issues" ? issueOpenPage(root, number) : prOpenPage(root, number);
    opening.catch((failure: unknown) => setFailed(String(failure)));
  };
  const select = (of: Section): void => {
    setFailed(null);
    setQuery("");
    setSection(of);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SectionBar section={section} provider={read?.listing?.provider ?? "github"} query={query} onSearch={setQuery} onSelect={select} onRefresh={() => setVersion((current) => current + 1)} />
      <Listed section={section} query={query} read={read} failed={failed} onOpen={open} />
    </div>
  );
}
