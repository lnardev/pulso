import { CircleDot, Folder, GitBranch, GitPullRequest, type LucideIcon, RefreshCw } from "lucide-react";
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
  description: string;
  /** The branch a request comes from. */
  branch: string | null;
  updatedAt: string;
  people: string[];
  /** What stands between a request and its merge. */
  merge: ReactNode;
  /** The checks of a request, or the state of an issue. */
  state: ReactNode;
}

function requestItem(request: ListedRequest): Item {
  const { number, title, author, description, branch, updatedAt, reviewers, draft, conflicts, review, checks } = request;
  return {
    number,
    title,
    author,
    description,
    branch,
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

const issueItem = ({ number, title, author, description, updatedAt, assignees }: ListedIssue): Item => ({
  number,
  title,
  author,
  description,
  branch: null,
  updatedAt,
  people: assignees,
  merge: null,
  state: <Pill label="Open" Icon={CircleDot} color={PILL_COLORS.green} />,
});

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

interface Layout {
  people: string;
  Icon: LucideIcon;
  columns: string[];
  grid: string;
  /** Where the last column goes. */
  updated: string;
}

/** One line per column when the panel is wide enough, stacked when it is not. */
const ROW = "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 px-3";

const LAYOUTS: Record<Section, Layout> = {
  requests: {
    people: "Reviewers",
    Icon: GitPullRequest,
    columns: ["ID", "Title / context", "Reviewers", "Checks", "Merge", "Updated"],
    grid: "@3xl:grid-cols-[5rem_minmax(0,1fr)_8rem_7rem_8rem_6rem]",
    updated: "@3xl:col-start-6",
  },
  issues: {
    people: "Assignees",
    Icon: CircleDot,
    columns: ["ID", "Title / context", "Assignees", "Status", "Updated"],
    grid: "@3xl:grid-cols-[5rem_minmax(0,1fr)_9rem_9rem_7rem]",
    updated: "@3xl:col-start-5",
  },
};

function Head({ columns, grid }: Layout) {
  return (
    <div className={`${ROW} ${grid} hidden border-b border-border py-2 text-xs font-semibold uppercase tracking-wide text-muted @3xl:grid`}>
      {columns.map((column) => (
        <span key={column}>{column}</span>
      ))}
    </div>
  );
}

interface RowProps {
  item: Item;
  section: Section;
  repository: string;
  onOpen: (number: number) => void;
}

/** The title of a row and what surrounds it. */
function Context({ item, repository }: { item: Item; repository: string }) {
  return (
    <span className="col-span-2 flex min-w-0 flex-col gap-1 @3xl:col-span-1 @3xl:col-start-2 @3xl:row-start-1">
      <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="break-words text-sm font-medium">{item.title}</span>
        <span className="inline-flex items-center gap-1 text-xs text-muted">
          <Folder size={12} className="text-accent" aria-hidden />
          <span>{repository}</span>
        </span>
      </span>
      {item.description && <span className="line-clamp-1 break-words text-xs text-muted">{item.description}</span>}
      <span className="flex flex-wrap items-center gap-x-3 text-xs text-muted">
        {item.author && <span>{item.author}</span>}
        {item.branch && (
          <span className="inline-flex min-w-0 items-center gap-1">
            <GitBranch size={12} aria-hidden />
            <span className="break-all">{item.branch}</span>
          </span>
        )}
      </span>
    </span>
  );
}

function Row({ item, section, repository, onOpen }: RowProps) {
  const { people, Icon, grid, updated } = LAYOUTS[section];
  const names = item.people.join(", ");
  return (
    <li className="border-b border-border">
      <button type="button" className={`${ROW} ${grid} w-full items-center gap-y-1 py-3 text-left hover:bg-hover`} onClick={() => onOpen(item.number)}>
        <span className="inline-flex items-center gap-1 justify-self-start whitespace-nowrap rounded-md border border-border px-1.5 py-0.5 text-xs text-muted @3xl:col-start-1 @3xl:row-start-1">
          <Icon size={12} aria-hidden />#{item.number}
        </span>
        <Context item={item} repository={repository} />
        <span className="col-span-2 break-words text-xs text-muted @3xl:col-span-1 @3xl:col-start-3 @3xl:row-start-1">
          {names && <span className="@3xl:hidden">{`${people}: ${names}`}</span>}
          <span className="hidden @3xl:inline">{names || "–"}</span>
        </span>
        <span className="col-start-2 row-start-1 flex flex-col items-end gap-1 @3xl:col-start-4 @3xl:items-start">
          {item.state || <span className="hidden text-xs text-muted @3xl:inline">–</span>}
        </span>
        {section === "requests" && (
          <span className="col-span-2 flex flex-wrap gap-x-2 text-xs text-muted @3xl:col-span-1 @3xl:col-start-5 @3xl:row-start-1 @3xl:flex-col">
            {item.merge || <span className="hidden @3xl:inline">–</span>}
          </span>
        )}
        <span className={`col-span-2 text-xs text-muted @3xl:col-span-1 ${updated} @3xl:row-start-1`}>
          {item.updatedAt && since(Date.parse(item.updatedAt) / 1000)}
        </span>
      </button>
    </li>
  );
}

function Rows({ items, ...shared }: Omit<RowProps, "item"> & { items: Item[] }) {
  return (
    <>
      <Head {...LAYOUTS[shared.section]} />
      <ul>
        {items.map((item) => (
          <Row key={item.number} item={item} {...shared} />
        ))}
      </ul>
    </>
  );
}

interface BarProps {
  section: Section;
  provider: Provider;
  onSelect: (section: Section) => void;
  onRefresh: () => void;
}

function SectionBar({ section, provider, onSelect, onRefresh }: BarProps) {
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
      <button type="button" className="icon-button ml-auto" aria-label="Refresh" title="Refresh" onClick={onRefresh}>
        <RefreshCw size={14} aria-hidden />
      </button>
    </div>
  );
}

interface ListedProps {
  section: Section;
  repository: string;
  read: Read | null;
  /** Why a page could not be opened. */
  failed: string | null;
  onOpen: (number: number) => void;
}

function Listed({ section, repository, read, failed, onOpen }: ListedProps) {
  const listing = read?.listing;
  const nouns = section === "issues" ? "issues" : `${NOUN[listing?.provider ?? "github"]}s`;
  const error = failed ?? read?.error;
  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto">
      {error && (
        <p role="alert" className="select-text break-words px-3 py-2 text-xs text-red-400">
          {error}
        </p>
      )}
      {!read && <p className="px-3 py-2 text-xs text-muted">Loading…</p>}
      {listing && listing.items.length === 0 && <p className="px-3 py-4 text-center text-sm text-muted">No open {nouns}</p>}
      {listing && listing.items.length > 0 && <Rows section={section} repository={repository} items={listing.items} onOpen={onOpen} />}
      {listing?.more && <p className="px-3 py-2 text-xs text-muted">Only the first {listing.items.length} are shown</p>}
    </div>
  );
}

/** The open pull requests and issues of a repository, one list at a time. */
export function HostingView({ root }: { root: string }) {
  const [section, setSection] = useState<Section>("requests");
  const [version, setVersion] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const read = useListing(section, root, version);

  const open = (number: number): void => {
    setFailed(null);
    const opening = section === "issues" ? issueOpenPage(root, number) : prOpenPage(root, number);
    opening.catch((failure: unknown) => setFailed(String(failure)));
  };
  const select = (of: Section): void => {
    setFailed(null);
    setSection(of);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SectionBar section={section} provider={read?.listing?.provider ?? "github"} onSelect={select} onRefresh={() => setVersion((current) => current + 1)} />
      <Listed section={section} repository={root.split(/[\\/]/).filter(Boolean).pop() ?? root} read={read} failed={failed} onOpen={open} />
    </div>
  );
}
