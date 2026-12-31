// A finished release in one card: name, version, one headline sentence, a version, build and state
// per platform (released, in review, processing, failed), highlights, what to test, known issues and
// links. Sibling of the release dashboard (core/release.ts), whose status words it shares, so CI and
// store states read the same in both. Generic: any product, any platform names.

import { type ReleaseStatus, platformIcon, readStatus } from "./release";

export interface SummaryPlatform {
  name: string;
  version?: string;
  build?: string;
  status: ReleaseStatus | null;
  detail?: string;
  url?: string;
  icon: string;
}

export interface SummaryEntry {
  title: string;
  detail?: string;
  url?: string;
}

export interface SummaryLink {
  label: string;
  href: string;
  icon: string;
}

export interface ReleaseSummaryModel {
  name?: string;
  version?: string;
  build?: string;
  date?: string;
  headline?: string;
  state: ReleaseStatus | null;
  platforms: SummaryPlatform[];
  highlights: SummaryEntry[];
  test: SummaryEntry[];
  issues: SummaryEntry[];
  links: SummaryLink[];
}

const s = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : undefined);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** The fields a card gives as props, laid over the file's data (which may also carry build, date and state). */
export const SUMMARY_PROPS = ["name", "version", "headline", "platforms", "highlights", "test", "issues", "links"] as const;

/** A platform's icon: command lines and plugins get their own; the rest as the release dashboard draws them. */
export function summaryIcon(name: string, icon?: string): string {
  if (icon) return icon;
  const n = name.toLowerCase();
  if (/\b(cli|terminal|shell|command[- ]line)\b/.test(n)) return "square-terminal";
  if (/plugin|extension|package|library|sdk|npm|crate|gem\b|pypi/.test(n)) return "layers";
  if (/phone|ios|android|mobile|watch|tablet|ipad|tv|vision|web|site|browser|server|api|backend|mac|desktop|windows|linux/.test(n)) return platformIcon(name);
  return "rocket";
}

/** Lists written as arrays, or as objects keyed by name ({ web: "released" } or { web: { state } }). */
function entries(v: unknown): [string | undefined, unknown][] {
  if (Array.isArray(v)) return v.map((x) => [undefined, x]);
  const o = obj(v);
  return o ? Object.entries(o) : [];
}

function platforms(v: unknown, problems: string[]): SummaryPlatform[] {
  if (v == null) return [];
  if (!Array.isArray(v) && !obj(v)) problems.push("platforms needs a list of {name, version, build, state, url}");
  const out: SummaryPlatform[] = [];
  entries(v).forEach(([key, x], k) => {
    const o = obj(x);
    const name = s(o?.name ?? o?.platform ?? o?.title ?? key ?? (typeof x === "string" ? x : undefined));
    if (!name) return problems.push(`platform ${k + 1} needs a name`);
    const raw = o ? (o.state ?? o.status ?? o.conclusion) : key !== undefined ? x : undefined;
    out.push({ name, version: s(o?.version), build: s(o?.build), status: readStatus(raw), detail: s(o?.detail ?? o?.note), url: s(o?.url ?? o?.href ?? o?.link), icon: summaryIcon(name, s(o?.icon)) });
  });
  return out;
}

function list(v: unknown, what: string, problems: string[]): SummaryEntry[] {
  if (v == null) return [];
  const xs = Array.isArray(v) ? v : typeof v === "string" ? [v] : null;
  if (!xs) {
    problems.push(`${what} needs a list of strings or {title, detail}`);
    return [];
  }
  const out: SummaryEntry[] = [];
  xs.forEach((x, k) => {
    const o = obj(x);
    const title = s(o ? (o.title ?? o.text ?? o.label ?? o.name) : x);
    if (!title) return problems.push(`${what} ${k + 1} needs text`);
    out.push({ title, detail: s(o?.detail ?? o?.note), url: s(o?.url ?? o?.href) });
  });
  return out;
}

/** A link's icon from what it points at: a store or beta page, release notes, a pull request, a CI run. */
export function linkIcon(label: string, href: string): string {
  const t = `${label} ${href}`.toLowerCase();
  if (/\/pull\/|\/merge_requests\/|pull request|\bpr\b/.test(t)) return "git-pull-request";
  if (/\/actions\/runs\/|\/pipelines?\/|\/builds?\/|\bci\b|workflow|pipeline/.test(t)) return "workflow";
  if (/\/releases?\b|release notes|changelog|notes/.test(t)) return "file-text";
  if (/testflight|beta|preview|staging/.test(t)) return "flask-conical";
  return "external-link";
}

function links(v: unknown, problems: string[]): SummaryLink[] {
  if (v == null) return [];
  if (!Array.isArray(v) && !obj(v)) {
    problems.push("links needs a list of {label, href}");
    return [];
  }
  const out: SummaryLink[] = [];
  entries(v).forEach(([key, x], k) => {
    const o = obj(x);
    const href = s(o ? (o.href ?? o.url ?? o.link) : x);
    if (!href) return problems.push(`link ${k + 1} needs an href`);
    const label = s(o?.label ?? o?.title ?? o?.name ?? key) ?? href.replace(/^https?:\/\//, "").replace(/\/$/, "");
    out.push({ label, href, icon: s(o?.icon) ?? linkIcon(label, href) });
  });
  return out;
}

export function normalizeReleaseSummary(v: unknown): { model: ReleaseSummaryModel; problems: string[] } {
  const problems: string[] = [];
  const o = obj(v) ?? {};
  if (!obj(v)) problems.push("ReleaseSummary needs { name, version, headline, platforms, highlights, test, issues, links }");
  const model: ReleaseSummaryModel = {
    name: s(o.name ?? o.app ?? o.product),
    version: s(o.version),
    build: s(o.build),
    date: s(o.date ?? o.released ?? o.releasedAt),
    headline: s(o.headline ?? o.summary),
    state: readStatus(o.state ?? o.status),
    platforms: platforms(o.platforms, problems),
    highlights: list(o.highlights, "highlight", problems),
    test: list(o.test ?? o.toTest ?? o.testing, "test item", problems),
    issues: list(o.issues ?? o.knownIssues, "issue", problems),
    links: links(o.links, problems),
  };
  if (!model.name && !model.version && !model.headline) problems.push("ReleaseSummary needs a name, version or headline");
  return { model, problems };
}

/** The state at the top: the one given, else what the platforms add up to ("2 of 3 released"). */
export function summaryState(m: ReleaseSummaryModel): ReleaseStatus | null {
  if (m.state) return m.state;
  const all = m.platforms.map((p) => p.status).filter((x): x is ReleaseStatus => !!x);
  if (!all.length) return null;
  const good = all.filter((x) => x.tone === "good").length;
  const bad = all.filter((x) => x.tone === "bad").length;
  if (good === all.length) {
    const label = all.every((x) => x.label === all[0].label) ? all[0].label : "Released";
    return { tone: "good", label, running: false };
  }
  if (bad) return { tone: "bad", label: all.length === 1 ? all[0].label : `${bad} of ${all.length} failed`, running: false };
  const running = all.some((x) => x.running && x.tone === "info");
  const tone = all.some((x) => x.tone === "warn") ? "warn" : running ? "info" : "neutral";
  if (all.length === 1) return all[0];
  return { tone, label: `${good} of ${all.length} released`, running };
}

/** "2.4.0 (418)" style line for a platform: its version and build, when they differ from the release's. */
export function platformLine(p: SummaryPlatform, m: Pick<ReleaseSummaryModel, "version" | "build">): string {
  const parts: string[] = [];
  if (p.version && p.version !== m.version) parts.push(p.version);
  if (p.build) parts.push(`build ${p.build}`);
  if (p.detail) parts.push(p.detail);
  return parts.join(", ");
}

export const SAMPLE_SUMMARY = {
  name: "Sprout",
  version: "2.4.0",
  date: "Nov 3",
  headline: "Shared lists arrive on every platform, and sync no longer drops edits made offline.",
  platforms: [
    { name: "Web", version: "2.4.0", state: "released", url: "https://example.com" },
    { name: "iOS", version: "2.4.0", build: "418", state: "in review", url: "https://example.com/beta" },
    { name: "Android", version: "2.4.0", build: "1207", state: "processing" },
    { name: "CLI", version: "2.4.0", state: "released", url: "https://example.com/cli" },
  ],
  highlights: ["Shared lists: invite anyone with a link, edits show up live", "Offline edits sync on reconnect without duplicates", "Search is about twice as fast on large accounts"],
  test: ["Share a list from iOS and edit it on the web at the same time", "Go offline, edit three items, reconnect: each edit lands once", "Search a list with more than 1,000 items"],
  issues: [{ title: "Android: the share sheet opens twice on some tablets", detail: "Fix is in 2.4.1" }],
  links: [
    { label: "Release notes", href: "https://example.com/releases/2.4.0" },
    { label: "Pull request", href: "https://example.com/pull/482" },
    { label: "CI run", href: "https://example.com/actions/runs/9921" },
  ],
};
