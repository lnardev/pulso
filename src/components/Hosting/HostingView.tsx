import { CircleDot, Folder, GitPullRequest, type LucideIcon, RefreshCw } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { since } from "../../lib/changes";
import { type Checks, issueList, issueOpenPage, type ListedIssue, type ListedRequest, type Provider, prList, prOpenPage, type Review } from "../../lib/tauri";
import { MARK, NOUN } from "../SidebarRight/PullRequest/words";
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
  /** Who reviews a request, or who an issue is assigned to. */
  people: string[];
  /** What stands between a request and its merge. */
  merge: ReactNode;
  /** The checks of a request, or the state of an issue. */
  state: ReactNode;
}

function requestItem(request: ListedRequest): Item {
  const { number, title, author, updatedAt, reviewers, draft, conflicts, review, checks } = request;
  return {
    number,
    title,
    author,
    updatedAt,
    people: reviewers,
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

const issueItem = ({ number, title, author, updatedAt, assignees }: ListedIssue): Item => ({
  number,
  title,
  author,
  updatedAt,
  people: assignees,
  merge: null,
  state: <Pill label="Open" Icon={CircleDot} color={PILL_COLORS.green} />,
});

/** Lower case and without accents, so that neither keeps a row from being found. */
const folded = (text: string): string => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** GitLab marks its merge requests apart from its issues. */
const markOf = (section: Section, provider: Provider): string => (section === "issues" ? "#" : MARK[provider]);

/** Looks only at what a row shows, so that no result is left unexplained. */
function matches({ number, title, author, people }: Item, mark: string, query: string): boolean {
  const wanted = folded(query.trim());
  return [`${mark}${number}`, title, author, ...people].some((text) => folded(text).includes(wanted));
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

interface Column {
  name: string;
  width: string;
  /** Keeps the column out of a panel too narrow for it. */
  from?: string;
}

/* Written whole so that Tailwind finds the classes. */
const MEDIUM = "hidden @2xl:table-cell";
const WIDE = "hidden @4xl:table-cell";

const ID: Column = { name: "ID", width: "w-20" };
const TITLE: Column = { name: "Title / context", width: "" };
const UPDATED: Column = { name: "Updated", width: "w-32", from: MEDIUM };

const LAYOUTS: Record<Section, { Icon: LucideIcon; columns: Column[] }> = {
  requests: {
    Icon: GitPullRequest,
    columns: [ID, TITLE, { name: "Reviewers", width: "w-36", from: WIDE }, { name: "Checks", width: "w-24" }, { name: "Merge", width: "w-36", from: MEDIUM }, UPDATED],
  },
  issues: {
    Icon: CircleDot,
    columns: [ID, TITLE, { name: "Assignees", width: "w-36", from: WIDE }, { name: "Status", width: "w-24" }, UPDATED],
  },
};

const CELL = "px-2 py-3 align-middle";
const NONE = <span className="text-muted">–</span>;

interface RowProps {
  item: Item;
  section: Section;
  repository: string;
  mark: string;
  onOpen: (number: number) => void;
}

function Row({ item, section, repository, mark, onOpen }: RowProps) {
  const { Icon } = LAYOUTS[section];
  const names = item.people.join(", ");
  return (
    <tr className="cursor-pointer border-b border-border hover:bg-hover" onClick={() => onOpen(item.number)}>
      <td className={CELL}>
        <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-border px-1.5 py-0.5">
          <Icon size={12} className="text-green-400" aria-hidden />
          {`${mark}${item.number}`}
        </span>
      </td>
      <td className={CELL}>
        <span className="flex items-center gap-3">
          {/* The click of the button reaches the row, so that the keyboard opens it too. */}
          <button type="button" className="min-w-0 truncate text-left text-sm font-medium" title={item.title}>{item.title}</button>
          <span className="hidden shrink-0 items-center gap-1 text-muted @2xl:inline-flex">
            <Folder size={12} className="text-accent" aria-hidden />
            <span>{repository}</span>
          </span>
        </span>
        <span className="block truncate text-muted">{item.author}</span>
      </td>
      <td className={`${CELL} ${WIDE} truncate border-l border-border text-muted`} title={names}>{names || "–"}</td>
      <td className={CELL}>{item.state || NONE}</td>
      {section === "requests" && (
        <td className={`${CELL} ${MEDIUM}`}>
          <span className="flex flex-col items-start">{item.merge || NONE}</span>
        </td>
      )}
      <td className={`${CELL} ${MEDIUM} text-muted`}>{item.updatedAt ? since(Date.parse(item.updatedAt) / 1000) : "–"}</td>
    </tr>
  );
}

function Rows({ items, ...shared }: Omit<RowProps, "item"> & { items: Item[] }) {
  return (
    <table className="w-full table-fixed border-collapse text-left text-xs">
      <thead>
        <tr className="border-b border-border uppercase tracking-wide text-muted">
          {LAYOUTS[shared.section].columns.map(({ name, width, from = "" }) => (
            <th key={name} scope="col" className={`truncate px-2 py-2 font-semibold ${width} ${from}`}>
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {items.map((item) => (
          <Row key={item.number} item={item} {...shared} />
        ))}
      </tbody>
    </table>
  );
}

interface BarProps {
  picker?: ReactNode;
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

function SectionBar({ picker, section, provider, query, onSearch, onSelect, onRefresh }: BarProps) {
  const labels: Record<Section, string> = { requests: provider === "gitlab" ? "MRs" : "PRs", issues: "Issues" };
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-4 border-b border-border px-3 text-sm">
      {/* A line of its own: beside the tabs it leaves no room to search. */}
      {picker && <div className="flex w-full pt-1.5">{picker}</div>}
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
  repository: string;
  query: string;
  read: Read | null;
  /** Why a page could not be opened. */
  failed: string | null;
  onOpen: (number: number) => void;
}

function Listed({ section, repository, query, read, failed, onOpen }: ListedProps) {
  const listing = read?.listing;
  const nouns = section === "issues" ? "issues" : `${NOUN[listing?.provider ?? "github"]}s`;
  const error = failed ?? read?.error;
  const mark = markOf(section, listing?.provider ?? "github");
  const found = listing?.items.filter((item) => matches(item, mark, query)) ?? [];
  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto">
      {error && (
        <p role="alert" className="select-text break-words px-3 py-2 text-xs text-red-400">
          {error}
        </p>
      )}
      {!read && <p className="px-3 py-2 text-xs text-muted">Loading…</p>}
      {listing && listing.items.length === 0 && <p className="px-3 py-4 text-center text-sm text-muted">No open {nouns}</p>}
      {listing && listing.items.length > 0 && found.length === 0 && <p className="px-3 py-4 text-center text-sm text-muted">No {nouns} match</p>}
      {found.length > 0 && <Rows section={section} repository={repository} mark={mark} items={found} onOpen={onOpen} />}
      {listing?.more && <p className="px-3 py-2 text-xs text-muted">Only the first {listing.items.length} are shown</p>}
    </div>
  );
}

/** The open pull requests and issues of a repository, one list at a time. */
export function HostingView({ root, picker }: { root: string; picker?: ReactNode }) {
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
      <SectionBar picker={picker} section={section} provider={read?.listing?.provider ?? "github"} query={query} onSearch={setQuery} onSelect={select} onRefresh={() => setVersion((current) => current + 1)} />
      <Listed section={section} repository={root.split(/[\\/]/).filter(Boolean).pop() ?? root} query={query} read={read} failed={failed} onOpen={open} />
    </div>
  );
}
