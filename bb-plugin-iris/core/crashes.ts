// Crashes' model: crash and error groups ranked by who they hit. Reads a plain row shape, the
// issue lists error trackers return (string counts, {type, value} metadata, [time, count] stats)
// and event-level exports, which are grouped here by issue with distinct installs as users.

export type CrashMark = "new" | "regressed" | null;
export type CrashStatus = "open" | "resolved" | "ignored";

export interface CrashGroup {
  id: string;
  title: string;
  /** The error's message, when the title is only its type. */
  message: string | null;
  frame: string | null;
  file: string | null;
  line: number | null;
  count: number | null;
  users: number | null;
  firstVersion: string | null;
  lastVersion: string | null;
  /** From one row per crash: the first ones are the earliest in this export, not the earliest ever. */
  earliestHere?: true;
  /** Epoch ms, or the words given ("2 h ago"). */
  firstSeen: number | string | null;
  lastSeen: number | string | null;
  mark: CrashMark;
  status: CrashStatus;
  trend: number[];
  /** Ready for a StackTrace: the headline, then a frame per line. */
  stack: string | null;
  url: string | null;
}

export const MAX_GROUPS = 1000;
const MAX_EVENTS = 50_000;

type Row = Record<string, unknown>;
const obj = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown, max = 500): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : typeof v === "number" && Number.isFinite(v) ? String(v) : null);
const first = (...vs: unknown[]): string | null => {
  for (const v of vs) {
    const t = text(v);
    if (t) return t;
  }
  return null;
};

/** 1234, "1,234" and "1.2k". */
export function readCount(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
  const m = typeof v === "string" && v.length < 24 ? /^([\d,]+(?:\.\d+)?)\s*([km]?)$/i.exec(v.trim()) : null;
  if (!m) return null;
  return Math.round(Number(m[1].replace(/,/g, "")) * ({ k: 1e3, m: 1e6 }[m[2].toLowerCase()] ?? 1));
}
const count = (...vs: unknown[]): number | null => {
  for (const v of vs) {
    const n = Array.isArray(v) ? v.length : readCount(v);
    if (n !== null) return n;
  }
  return null;
};

/** Epoch ms from an ISO date, "2026-11-04 10:00:00 UTC", epoch seconds or ms; other words stay as they are. */
function when(...vs: unknown[]): number | string | null {
  for (const v of vs) {
    if (typeof v === "number" && Number.isFinite(v) && v > 0) return v < 1e11 ? v * 1000 : v > 1e14 ? v / 1000 : v;
    const t = text(v, 60);
    if (!t) continue;
    const n = /^\d{4}-\d\d/.test(t) ? Date.parse(t.replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d(?::\d\d)?)(?:\.\d+)? ?UTC$/, "$1T$2Z")) : NaN;
    return Number.isFinite(n) ? n : t;
  }
  return null;
}

/** A version from "1.4.2", {version}, {display_version, build_version} or {shortVersion}. */
function version(...vs: unknown[]): string | null {
  for (const v of vs) {
    const o = obj(v);
    const main = text(v, 60) ?? first(o.shortVersion, o.display_version, o.version, o.name, o.app_version);
    const build = first(o.build_version, o.build);
    if (main) return build && build !== main ? `${main} (${build})` : main;
    if (build) return build;
  }
  return null;
}

/** Counts over time from [1, 2], [[time, n]], [{count}] or {"24h": [[time, n]]}. */
function trend(v: unknown): number[] {
  const o = obj(v);
  const raw = Array.isArray(v) ? v : (list(o["24h"]).length ? o["24h"] : list(o["14d"]).length ? o["14d"] : Object.values(o).find((x) => Array.isArray(x) && x.length)) ?? [];
  return list(raw).map((p) => readCount(Array.isArray(p) ? (Array.isArray(p[1]) ? obj(p[1][0]).count : p[1]) : typeof p === "object" ? (obj(p).count ?? obj(p).events_count ?? obj(p).value ?? obj(p).n) : p) ?? 0).slice(-60);
}

/** One frame as a line StackTrace reads: "at fn (file:line)". */
function frameLine(v: unknown): string | null {
  if (typeof v === "string") return v.trim() ? (/^\s/.test(v) ? v : `    ${v}`) : null;
  const o = obj(v);
  const fn = first(o.function, o.fn, o.symbol, o.method, o.name);
  const file = first(o.file, o.filename, o.absPath, o.path, o.library, o.module);
  const line = readCount(o.line ?? o.lineno ?? o.lineNo ?? o.lineNumber);
  if (!fn && !file) return null;
  return file ? `    at ${fn ?? "(anonymous)"} (${file}${line ? `:${line}` : ""})` : `    at ${fn}`;
}

function stackText(v: unknown, headline: string): string | null {
  if (typeof v === "string") return v.trim() ? v.slice(0, 40_000) : null;
  const o = obj(v);
  const frames = (Array.isArray(v) ? v : list(o.frames).length ? list(o.frames) : list(o.stacktrace)).slice(0, 200).map(frameLine).filter(Boolean);
  return frames.length ? `${headline}\n${frames.join("\n")}` : null;
}

function statusOf(o: Row): CrashStatus {
  const s = (first(o.status, o.state) ?? "").toLowerCase();
  if (o.resolved === true || /^(resolved|fixed|closed|done)/.test(s)) return "resolved";
  if (o.ignored === true || /^(ignored|muted|archived|snoozed|wontfix)/.test(s)) return "ignored";
  return "open";
}

function markOf(o: Row, version: string | null, judged: string | null): CrashMark {
  const words = [o.mark, o.substatus, o.status, o.state].map((w) => (text(w) ?? "").toLowerCase());
  if (o.regressed === true || o.isRegression === true || o.regression === true || words.some((w) => /^(regressed|regression|reopened)$/.test(w))) return "regressed";
  if (o.new === true || o.isNew === true || o.is_new === true || words.includes("new")) return "new";
  // The build being judged brought it: that is what new means here.
  return judged && version && (version === judged || version.startsWith(`${judged} (`)) ? "new" : null;
}

/** An https address a browser can open, or nothing. */
function webLink(t: string | null): string | null {
  if (!t || !/^https:\/\//.test(t)) return null;
  try {
    return new URL(t).host ? t : null;
  } catch {
    return null;
  }
}

function readGroup(raw: unknown, k: number, judged: string | null): CrashGroup | null {
  const o = obj(raw);
  const meta = obj(o.metadata);
  const type = first(o.exception, o.type_name, o.error_class, o.errorClass, meta.type, typeof o.type === "string" && !/^(error|default|crash|csp|fatal|non_fatal|anr)$/i.test(o.type) ? o.type : null);
  const said = first(o.message, o.subtitle, o.issue_subtitle, meta.value);
  const title = first(o.title, o.name, o.issue_title, o.error, meta.title) ?? (type && said ? `${type}: ${said}` : (type ?? said));
  if (!title) return null;
  const blame = obj(o.blame_frame ?? (typeof o.frame === "object" ? o.frame : null));
  const file = first(o.file, blame.file, blame.filename, meta.filename);
  const frame = first(typeof o.frame === "string" ? o.frame : null, o.topFrame, o.top_frame, o.culprit, o.location, blame.symbol, blame.function, meta.function, o.context) ?? file;
  const firstVersion = version(o.firstVersion, o.first_version, o.firstBuild, o.firstRelease, o.introduced, o.since);
  const lastVersion = version(o.lastVersion, o.last_version, o.lastBuild, o.lastRelease, o.version, o.build);
  const headline = title.includes(said ?? "") || !said ? title : `${title}: ${said}`;
  const url = webLink(first(o.url, o.permalink, o.link, o.html_url));
  return {
    id: first(o.id, o.shortId, o.issue_id, o.issueId) ?? `${k}`,
    title,
    message: said && !title.includes(said) ? said : null,
    frame,
    file,
    line: readCount(o.line ?? blame.line),
    count: count(o.count, o.events, o.eventCount, o.event_count, o.occurrences, o.total, o.crashes),
    users: count(o.users, o.userCount, o.user_count, o.usersAffected, o.affectedUsers, o.affected, o.installs, o.devices),
    firstVersion,
    lastVersion,
    firstSeen: when(o.firstSeen, o.first_seen, o.firstSeenAt),
    lastSeen: when(o.lastSeen, o.last_seen, o.lastSeenAt),
    mark: markOf(o, firstVersion, judged),
    status: statusOf(o),
    trend: trend(o.trend ?? o.stats ?? o.history),
    stack: stackText(o.stack ?? o.trace ?? o.stacktrace ?? o.stackTrace ?? o.frames, headline),
    url,
  };
}

/**
 * Event-level rows (one per crash, with issue_id and an install id) as groups. None is marked new:
 * an export filtered to one version starts every group in it, whenever the crash first happened.
 */
function groupEvents(events: Row[]): CrashGroup[] {
  const by = new Map<string, Row[]>();
  for (const e of events.slice(0, MAX_EVENTS)) {
    const id = text(e.issue_id)!;
    const l = by.get(id);
    if (l) l.push(e);
    else by.set(id, [e]);
  }
  return [...by].flatMap(([id, rows], k) => {
    // Each date is read once: sorting asks for it many times.
    const times = new Map<Row, number>();
    for (const e of rows) {
      const t = when(e.event_timestamp);
      times.set(e, typeof t === "number" ? t : 0);
    }
    const at = (e: Row) => times.get(e) ?? 0;
    rows.sort((a, b) => at(a) - at(b));
    const last = rows[rows.length - 1];
    const ex = obj(list(last.exceptions).find((x) => obj(x).blamed) ?? list(last.exceptions)[0]);
    const thread = obj(list(last.threads).find((x) => obj(x).crashed || obj(x).blamed));
    const error = obj(list(last.error)[0]);
    const installs = new Set(rows.map((e) => text(e.installation_uuid)).filter(Boolean));
    const t0 = at(rows[0]);
    const span = at(last) - t0;
    const buckets = span > 0 && t0 > 0 ? 12 : 0;
    const bars = new Array<number>(buckets).fill(0);
    if (buckets) for (const e of rows) bars[Math.min(buckets - 1, Math.floor(((at(e) - t0) / span) * buckets))]++;
    const g = readGroup(
      {
        id,
        title: first(last.issue_title, ex.title, thread.title, error.title, ex.type, last.error_type) ?? id,
        message: first(last.issue_subtitle, ex.exception_message, ex.subtitle, thread.subtitle, error.subtitle),
        blame_frame: last.blame_frame,
        count: rows.length,
        users: installs.size || null,
        firstVersion: rows[0].application,
        lastVersion: last.application,
        firstSeen: t0 || null,
        lastSeen: at(last) || null,
        trend: bars,
        frames: list(ex.frames).length ? ex.frames : list(thread.frames).length ? thread.frames : error.frames,
      },
      k,
      null,
    );
    return g ? [{ ...g, earliestHere: true as const }] : [];
  });
}

const rank = (g: CrashGroup) => (g.status !== "open" && g.mark !== "regressed" ? 2 : g.mark ? 0 : 1);

/** New and regressed first, then by users, then by events; resolved and ignored last. */
export function readCrashes(input: unknown, options: { version?: unknown } = {}): { groups: CrashGroup[]; more: number; problems: string[] } {
  const none = (problem: string) => ({ groups: [], more: 0, problems: [problem] });
  if (typeof input === "string") {
    try {
      return readCrashes(JSON.parse(input), options);
    } catch {
      return none("groups is text that isn't JSON: pass a loaded JSON export, or rows of {title, users, count}");
    }
  }
  const o = obj(input);
  const rows = Array.isArray(input) ? input : ([o.groups, o.issues, o.errors, o.crashes, o.items, o.data, o.results, o.rows].find(Array.isArray) as unknown[] | undefined);
  if (!rows) return none("needs groups: rows of {title, frame?, users, count, firstVersion?, lastVersion?, new?, regressed?, stack?}, or an error tracker's JSON export");
  const judged = text(options.version, 60);
  const events = rows.map(obj).filter((r) => text(r.issue_id) && (r.event_timestamp !== undefined || r.installation_uuid !== undefined || r.event_id !== undefined));
  const isEvents = events.length > 0 && events.length === rows.length;
  const groups = isEvents ? groupEvents(events) : rows.flatMap((r, k) => readGroup(typeof r === "string" ? { title: r } : r, k, judged) ?? []);
  const problems: string[] = [];
  const unreadable = isEvents ? 0 : rows.length - groups.length;
  if (unreadable) problems.push(`${unreadable} of ${rows.length} rows ${unreadable === 1 ? "has" : "have"} no title or exception`);
  if (isEvents && rows.length > MAX_EVENTS) problems.push(`shows the first ${MAX_EVENTS.toLocaleString("en-US")} of ${rows.length.toLocaleString("en-US")} events`);
  // Ranked by who they hit: with neither number there is nothing to rank by.
  if (groups.length > 1 && groups.every((g) => g.users === null && g.count === null)) problems.push("rows need users or count: the list is ranked by who each crash hits");
  groups.sort((a, b) => rank(a) - rank(b) || (b.users ?? -1) - (a.users ?? -1) || (b.count ?? -1) - (a.count ?? -1));
  return { groups: groups.slice(0, MAX_GROUPS), more: Math.max(0, groups.length - MAX_GROUPS), problems };
}

const DAY = 86_400_000;

/** "3 h ago" within a day, else "Nov 4" (with the year when it isn't this one); given words stay. */
export function seenLabel(t: number | string | null, now: number): string | null {
  if (t === null || typeof t === "string") return t;
  const ago = now - t;
  if (ago >= 0 && ago < 60_000) return "just now";
  if (ago >= 0 && ago < 3_600_000) return `${Math.floor(ago / 60_000)} min ago`;
  if (ago >= 0 && ago < DAY) return `${Math.floor(ago / 3_600_000)} h ago`;
  const year = new Date(t).getFullYear() !== new Date(now).getFullYear();
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) });
}

/** "1.4.0 to 1.4.2", or the one version there is. */
export function versionSpan(g: Pick<CrashGroup, "firstVersion" | "lastVersion">): string | null {
  const { firstVersion: a, lastVersion: b } = g;
  if (a && b && a !== b) return `${a} to ${b}`;
  return a && !b ? `since ${a}` : (a ?? b);
}
