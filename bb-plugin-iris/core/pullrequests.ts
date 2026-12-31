// PullRequests' rows in every form agents have at hand: `gh pr list --json ...`, GitHub's REST
// list, what bb:prs and bb:pr return, or rows written out. Each becomes one shape with one plain
// phrase for what blocks it, and the ones that need somebody come first. The server reads gh's
// answer through the same function, so a file and the live source draw alike.
import { pipelineStatus } from "./pipeline";
import type { ChecksState, PullRequestInfo, ReviewState } from "./project";
import type { ToneName as Tone } from "./tones";
import { readWhen } from "./when";

export interface PrCheck {
  name: string;
  url: string | null;
}

export interface PrChecks {
  state: ChecksState;
  total: number;
  passed: number;
  failed: number;
  pending: number;
  failing: PrCheck[];
  running: string[];
}

export interface PrItem {
  number: number | null;
  title: string;
  url: string | null;
  author: string | null;
  state: PullRequestInfo["state"];
  base: string | null;
  head: string | null;
  createdAt: number | null;
  updatedAt: number | null;
  /** When it was merged or closed. */
  endedAt: number | null;
  labels: string[];
  checks: PrChecks;
  /** Null when the row doesn't say. */
  review: ReviewState | null;
  /** Null when the row doesn't say; "unknown" while GitHub is still working it out. */
  mergeability: PullRequestInfo["mergeability"] | "behind" | "no_conflicts" | null;
  autoMerge: boolean;
  inMergeQueue: boolean;
  /** The row's own words for what blocks it. */
  blocked: string | null;
}

export type PrGroup = "attention" | "ready" | "waiting" | "draft" | "merged" | "closed";
export const PR_GROUPS: readonly PrGroup[] = ["attention", "ready", "waiting", "draft", "merged", "closed"];

export interface PrVerdict {
  group: PrGroup;
  phrase: string;
  tone: Tone;
}

export interface PrList {
  items: PrItem[];
  /** More pull requests match than were read. */
  more: boolean;
  /** What the reader should know about where the list comes from. */
  note: string | null;
  problems: string[];
}

export const MAX_PRS = 1000;
const MAX_TITLE = 300;
const MAX_NAMES = 50;

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown, max = 200): string | null => (typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ").slice(0, max) : null);
const count = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : Array.isArray(v) ? v.length : null);
const https = (v: unknown): string | null => (typeof v === "string" && /^https:\/\//.test(v.trim()) ? v.trim() : null);
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

const NO_CHECKS: PrChecks = { state: "unknown", total: 0, passed: 0, failed: 0, pending: 0, failing: [], running: [] };

function stateOfCounts(c: { total: number; failed: number; pending: number }): ChecksState {
  return c.failed ? "failing" : c.pending ? "pending" : c.total ? "passing" : "no_checks";
}

/** A list of checks (gh's statusCheckRollup, or {name, status}): the latest of each name counts. */
function checkList(list: unknown[]): PrChecks {
  const latest = new Map<string, { at: number; name: string; url: string | null; status: string | null }>();
  list.slice(0, 2000).forEach((v, k) => {
    const o = typeof v === "string" ? { name: v } : rec(v);
    if (!o) return;
    const r = o as Record<string, unknown>;
    const name = text(r.name) ?? text(r.context) ?? text(r.workflowName) ?? `Check ${k + 1}`;
    const at = readWhen(r.startedAt ?? r.createdAt, 0) ?? 0;
    const key = `${text(r.workflowName) ?? ""}\0${name}`;
    const before = latest.get(key);
    if (before && before.at > at) return;
    // gh writes status "" with the outcome in conclusion while a run is on, and "expected" for a check that hasn't reported.
    const raw = text(r.status) ?? text(r.state) ?? text(r.bucket);
    const status = raw && /^expected$/i.test(raw) ? "queued" : pipelineStatus(raw, text(r.conclusion) ?? undefined);
    latest.set(key, { at, name, url: https(r.detailsUrl) ?? https(r.targetUrl) ?? https(r.link) ?? https(r.url) ?? https(r.html_url), status });
  });
  const out: PrChecks = { ...NO_CHECKS, failing: [], running: [] };
  for (const c of latest.values()) {
    out.total++;
    if (c.status === "passed") out.passed++;
    // GitHub holds a merge for a cancelled check as for a failed one.
    else if (c.status === "failed" || c.status === "cancelled") {
      out.failed++;
      if (out.failing.length < MAX_NAMES) out.failing.push({ name: c.name, url: c.url });
    } else if (c.status === "running" || c.status === "queued") {
      out.pending++;
      if (out.running.length < MAX_NAMES) out.running.push(c.name);
    }
  }
  out.state = stateOfCounts(out);
  return out;
}

const CHECK_WORDS: [RegExp, ChecksState][] = [
  [/^(pass|passed|passing|success|succeeded|ok|green)$/i, "passing"],
  [/^(fail|failed|failing|failure|error|red)$/i, "failing"],
  [/^(pending|running|queued|in[_ ]progress|yellow)$/i, "pending"],
  [/^(none|no[_ ]checks)$/i, "no_checks"],
];

function names(v: unknown): PrCheck[] {
  if (!Array.isArray(v)) return [];
  return v
    .slice(0, MAX_NAMES)
    .map((x) => (typeof x === "string" ? { name: x.slice(0, 200), url: null } : { name: text(rec(x)?.name) ?? text(rec(x)?.context) ?? "", url: https(rec(x)?.url) ?? https(rec(x)?.detailsUrl) }))
    .filter((x) => x.name);
}

/** Checks as a list, counts, a word or true/false. */
export function readChecks(v: unknown): PrChecks {
  if (Array.isArray(v)) return checkList(v);
  if (typeof v === "boolean") return { ...NO_CHECKS, state: v ? "passing" : "failing" };
  if (typeof v === "string") {
    const hit = CHECK_WORDS.find(([re]) => re.test(v.trim()));
    if (hit) return { ...NO_CHECKS, state: hit[1] };
    // "4 passed, 1 failed", "3 running"
    const n = (re: RegExp) => Number(re.exec(v)?.[1] ?? 0);
    const c = { passed: n(/(\d+)\s*(?:pass|ok|success)/i), failed: n(/(\d+)\s*fail/i), pending: n(/(\d+)\s*(?:pending|running|queued)/i) };
    const total = c.passed + c.failed + c.pending;
    return total ? { ...NO_CHECKS, ...c, total, state: stateOfCounts({ ...c, total }) } : NO_CHECKS;
  }
  const o = rec(v);
  if (!o) return NO_CHECKS;
  const failing = names(o.failing ?? o.failures ?? (Array.isArray(o.failed) ? o.failed : undefined));
  const passed = count(o.passed ?? o.passing ?? o.success) ?? 0;
  const failed = Math.max(count(o.failed) ?? 0, failing.length);
  const running = names(Array.isArray(o.running) ? o.running : o.pending).map((x) => x.name);
  const pending = Math.max(count(o.pending) ?? 0, count(o.running) ?? 0);
  const total = Math.max(count(o.total) ?? 0, passed + failed + pending);
  const word = typeof o.state === "string" ? (CHECK_WORDS.find(([re]) => re.test((o.state as string).trim()))?.[1] ?? null) : null;
  return { state: total ? stateOfCounts({ total, failed, pending }) : (word ?? (o.state === undefined && Object.keys(o).length ? "no_checks" : "unknown")), total, passed, failed, pending, failing, running };
}

function readReview(o: Record<string, unknown>): ReviewState | null {
  const r = rec(o.review);
  const raw = "reviewDecision" in o ? o.reviewDecision : (r?.state ?? o.review ?? o.reviewState);
  const requested = (count(o.reviewRequests) ?? count(o.requested_reviewers) ?? 0) > 0 || (count(r?.requests) ?? 0) > 0;
  if (raw === undefined) return o.approved === true ? "approved" : requested ? "review_requested" : null;
  const w = String(raw ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (/^(approved|approve|lgtm)$/.test(w)) return "approved";
  if (/^(changes_requested|request_changes|rejected|changes)$/.test(w)) return "changes_requested";
  if (/^(review_required|required|needed|needs_review|waiting|pending|waiting_for_review)$/.test(w)) return "review_required";
  if (/^(review_requested|requested)$/.test(w) || requested) return "review_requested";
  if (w === "" || w === "none" || w === "null" || w === "not_required") return "none";
  return null;
}

function readMergeability(o: Record<string, unknown>): PrItem["mergeability"] {
  if (o.conflicts === true || o.conflict === true || o.hasConflicts === true) return "conflicts";
  const m = o.mergeable ?? o.mergeability;
  const w = typeof m === "string" ? m.trim().toLowerCase() : "";
  const status = (text(o.mergeStateStatus) ?? text(o.mergeable_state) ?? "").toLowerCase();
  if (w === "conflicting" || w === "conflicts" || status === "dirty" || (m === false && !status)) return "conflicts";
  if (status === "behind" || w === "behind") return "behind";
  if (status === "blocked" || w === "blocked") return "blocked";
  if (status === "clean" || status === "has_hooks" || status === "unstable") return "mergeable";
  // GitHub's own MERGEABLE only means no conflicts: without mergeStateStatus a branch rule may still block it.
  if (m === "MERGEABLE") return "no_conflicts";
  if (w === "mergeable" || m === true || o.conflicts === false) return "mergeable";
  if (w === "draft" || status === "draft") return "draft";
  if (w === "unknown" || status === "unknown" || o.mergeable === null) return "unknown";
  return null;
}

function readState(o: Record<string, unknown>): PrItem["state"] {
  const s = String(o.state ?? o.status ?? "").trim().toLowerCase();
  if (s === "merged" || o.merged === true || o.mergedAt || o.merged_at) return "merged";
  if (s === "closed") return "closed";
  if (s === "draft" || o.isDraft === true || o.draft === true) return "draft";
  return "open";
}

/** One pull request, or null when the row names neither a number nor a title. */
export function readPullRequest(v: unknown, now: number): PrItem | null {
  const o = rec(v);
  if (!o) return null;
  const url = https(o.url) ?? https(o.html_url) ?? https(o.link);
  const n = Number(typeof o.number === "string" ? o.number.replace(/^#/, "") : (o.number ?? o.pr ?? /\/pull\/(\d+)/.exec(url ?? "")?.[1]));
  const number = Number.isInteger(n) && n > 0 ? n : null;
  const title = text(o.title, MAX_TITLE) ?? text(o.name, MAX_TITLE);
  if (!title && number === null) return null;
  const author = rec(o.author) ?? rec(o.user);
  const state = readState(o);
  const ref = (key: string) => text(rec(o[key])?.ref) ?? text(o[key]);
  return {
    number,
    title: title ?? `Pull request #${number}`,
    url,
    author: text(author?.login) ?? text(author?.name) ?? text(o.author) ?? text(o.user),
    state,
    base: text(o.baseRefName) ?? ref("base"),
    head: text(o.headRefName) ?? ref("head") ?? text(o.branch),
    createdAt: readWhen(o.createdAt ?? o.created_at, now),
    updatedAt: readWhen(o.updatedAt ?? o.updated_at ?? o.updated, now),
    endedAt: state === "merged" || state === "closed" ? readWhen(o.endedAt ?? o.mergedAt ?? o.merged_at ?? o.closedAt ?? o.closed_at, now) : null,
    labels: Array.isArray(o.labels) ? o.labels.map((l) => (typeof l === "string" ? l : text(rec(l)?.name))).filter((l): l is string => !!l).slice(0, 10) : [],
    checks: readChecks(o.statusCheckRollup ?? o.checks ?? o.ci),
    review: readReview(o),
    mergeability: readMergeability(o),
    autoMerge: o.autoMerge === true || rec(o.autoMergeRequest) !== null,
    inMergeQueue: o.inMergeQueue === true || o.isInMergeQueue === true,
    blocked: text(o.blocked) ?? text(o.blocker) ?? text(o.blockedBy),
  };
}

const LIST_KEYS = ["prs", "items", "pullRequests", "pull_requests", "nodes", "data", "rows"];

/** Every accepted form of the items prop. */
export function readPullRequests(input: unknown, now: number): PrList {
  const out: PrList = { items: [], more: false, note: null, problems: [] };
  let v = input;
  if (v === undefined || v === null) return out;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      out.problems.push("items is text, not a list: load the JSON that gh pr list --json prints");
      return out;
    }
  }
  const o = rec(v);
  if (o) {
    out.more = o.more === true;
    out.note = text(o.note, 400);
    const key = LIST_KEYS.find((k) => Array.isArray(o[k]));
    if (key) v = o[key];
    else if (o.number !== undefined || o.title !== undefined) v = [o];
  }
  if (!Array.isArray(v)) {
    out.problems.push("items needs a list of pull requests, as gh pr list --json prints it");
    return out;
  }
  let bad = 0;
  for (const row of v.slice(0, MAX_PRS)) {
    const pr = readPullRequest(row, now);
    if (pr) out.items.push(pr);
    else bad++;
  }
  if (bad) out.problems.push(`${plural(bad, "row")} ${bad === 1 ? "has" : "have"} neither a number nor a title`);
  if (v.length > MAX_PRS) out.problems.push(`showing the first ${MAX_PRS.toLocaleString("en-US")} of ${v.length.toLocaleString("en-US")} pull requests`);
  return out;
}

const join = (list: string[]) => list.map((s, k) => (k ? s[0].toLowerCase() + s.slice(1) : s)).join(", ");

/** What blocks a pull request, in one plain phrase, and which group it belongs to. */
export function prVerdict(pr: PrItem): PrVerdict {
  if (pr.state === "merged") return { group: "merged", phrase: "Merged", tone: "neutral" };
  if (pr.state === "closed") return { group: "closed", phrase: "Closed without merging", tone: "neutral" };
  const c = pr.checks;
  const failing = c.state === "failing" ? (c.failed ? `${plural(c.failed, "check")} failing` : "Checks failing") : null;
  const conflicts = pr.mergeability === "conflicts" ? (pr.base ? `Conflicts with ${pr.base}` : "Has conflicts") : null;
  if (pr.state === "draft") {
    const why = [conflicts, failing].filter((x): x is string => x !== null);
    return { group: "draft", phrase: why.length ? `Draft, ${join(why.map((w, k) => (k ? w : w[0].toLowerCase() + w.slice(1))))}` : "Draft", tone: "neutral" };
  }
  if (pr.blocked) return { group: "attention", phrase: pr.blocked, tone: "warn" };
  const changes = pr.review === "changes_requested" ? "Changes requested" : null;
  const needs = [conflicts, failing, changes].filter((x): x is string => x !== null);
  if (needs.length) return { group: "attention", phrase: join(needs), tone: conflicts || failing ? "bad" : "warn" };
  if (pr.inMergeQueue) return { group: "waiting", phrase: "In the merge queue", tone: "info" };
  const review = pr.review === "review_required" || pr.review === "review_requested" ? "Waiting for review" : null;
  const running = c.state === "pending" ? (c.pending ? `${plural(c.pending, "check")} running` : "Checks running") : null;
  if (running || review) return { group: "waiting", phrase: join([running, review].filter((x): x is string => x !== null)), tone: "warn" };
  if (pr.mergeability === "behind") return { group: "waiting", phrase: pr.base ? `Behind ${pr.base}, needs an update` : "Behind its base, needs an update", tone: "warn" };
  if (pr.mergeability === "blocked") return { group: "waiting", phrase: "Blocked by a branch rule", tone: "warn" };
  if (pr.mergeability === "unknown") return { group: "waiting", phrase: "GitHub is still checking for conflicts", tone: "neutral" };
  const checksFine = c.state === "passing" || c.state === "no_checks";
  // Ready is a claim: it needs GitHub's word on conflicts, or passing checks with an approval.
  if (checksFine && (pr.mergeability === "mergeable" || (pr.review === "approved" && c.state === "passing"))) return { group: "ready", phrase: pr.autoMerge ? "Ready, merges by itself" : "Ready to merge", tone: "good" };
  if (pr.review === "approved") return { group: "waiting", phrase: "Approved", tone: "good" };
  if (c.state === "passing") return { group: "waiting", phrase: "Checks passing", tone: "good" };
  return { group: "waiting", phrase: "Open", tone: "neutral" };
}

export interface PrRow {
  pr: PrItem;
  verdict: PrVerdict;
}

/** Rows in reading order: what needs somebody, ready, waiting, drafts, then merged and closed; newest first within each. */
export function prRows(items: readonly PrItem[]): PrRow[] {
  const at = (p: PrItem) => p.endedAt ?? p.updatedAt ?? p.createdAt ?? 0;
  return items
    .map((pr) => ({ pr, verdict: prVerdict(pr) }))
    .sort((a, b) => PR_GROUPS.indexOf(a.verdict.group) - PR_GROUPS.indexOf(b.verdict.group) || at(b.pr) - at(a.pr) || (b.pr.number ?? 0) - (a.pr.number ?? 0));
}

/** "2 need attention, 1 ready to merge, 1 waiting, 3 merged". */
export function prRollup(rows: readonly PrRow[]): string {
  const n = (g: PrGroup) => rows.filter((r) => r.verdict.group === g).length;
  const [attention, ready, waiting, draft, merged, closed] = PR_GROUPS.map(n);
  return [
    attention ? `${attention} ${attention === 1 ? "needs" : "need"} attention` : "",
    ready ? `${ready} ready to merge` : "",
    waiting ? `${waiting} waiting` : "",
    draft ? plural(draft, "draft") : "",
    merged ? `${merged} merged` : "",
    closed ? `${closed} closed` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/** "4 passed, 1 failed, 1 running, 2 skipped". */
export function checksText(c: { total: number; passed: number; failed: number; pending: number }): string {
  const other = Math.max(0, c.total - c.passed - c.failed - c.pending);
  return [c.passed ? `${c.passed} passed` : "", c.failed ? `${c.failed} failed` : "", c.pending ? `${c.pending} running` : "", other ? `${other} other` : ""].filter(Boolean).join(", ");
}
