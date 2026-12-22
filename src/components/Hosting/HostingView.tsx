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
  people: string[];
  /** Said after the author. */
  notes: ReactNode;
  /** Said under the people. */
  verdict: ReactNode;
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
    notes: (
      <>
        {draft && <span>Draft</span>}
        {conflicts && <span className="text-red-400">Conflicts</span>}
      </>
    ),
    verdict: review && <span className={`block text-xs ${REVIEW_COLORS[review]}`}>{REVIEWS[review]}</span>,
    state: checks && <Pill label={CHECK_NAMES[checks]} {...CHECK_LOOKS[checks]} />,
  };
}

const issueItem = ({ number, title, author, updatedAt, assignees }: ListedIssue): Item => ({
  number,
  title,
  author,
  updatedAt,
  people: assignees,
  notes: null,
  verdict: null,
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

const HEADS: Record<Section, { people: string; Icon: LucideIcon }> = {
  requests: { people: "Reviewers", Icon: GitPullRequest },
  issues: { people: "Assignees", Icon: CircleDot },
};

function Rows({ section, items, onOpen }: { section: Section; items: Item[]; onOpen: (number: number) => void }) {
  const { people, Icon } = HEADS[section];
  return (
    <ul>
      {items.map((item) => (
        <li key={item.number} className="border-b border-border">
          <button type="button" className="flex w-full flex-col gap-1 px-3 py-2 text-left hover:bg-hover" onClick={() => onOpen(item.number)}>
            <span className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-border px-1.5 py-0.5 text-xs">
                <Icon size={12} className="text-accent" aria-hidden />#{item.number}
              </span>
              {item.state}
            </span>
            <span className="break-words text-sm font-medium">{item.title}</span>
            <span className="flex flex-wrap gap-x-2 text-xs text-muted">
              <span>{item.author}</span>
              {item.updatedAt && <span>{since(Date.parse(item.updatedAt) / 1000)}</span>}
              {item.notes}
            </span>
            {item.people.length > 0 && (
              <span className="break-words text-xs text-muted">
                {people}: {item.people.join(", ")}
              </span>
            )}
            {item.verdict}
          </button>
        </li>
      ))}
    </ul>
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
  read: Read | null;
  /** Why a page could not be opened. */
  failed: string | null;
  onOpen: (number: number) => void;
}

function Listed({ section, read, failed, onOpen }: ListedProps) {
  const listing = read?.listing;
  const nouns = section === "issues" ? "issues" : `${NOUN[listing?.provider ?? "github"]}s`;
  const error = failed ?? read?.error;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {error && (
        <p role="alert" className="select-text break-words px-3 py-2 text-xs text-red-400">
          {error}
        </p>
      )}
      {!read && <p className="px-3 py-2 text-xs text-muted">Loading…</p>}
      {listing && listing.items.length === 0 && <p className="px-3 py-4 text-center text-sm text-muted">No open {nouns}</p>}
      {listing && listing.items.length > 0 && <Rows section={section} items={listing.items} onOpen={onOpen} />}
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
      <Listed section={section} read={read} failed={failed} onOpen={open} />
    </div>
  );
}
