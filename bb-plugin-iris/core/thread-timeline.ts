// ThreadTimeline's model: when each thread worked, waited on the person, sat idle or failed.
// bb-source.ts builds the spans from bb's thread events with spansFromEvents; a card can also give
// its own. Gaps between spans read as idle.
import { readTime } from "./thread-status";

export type SpanState = "working" | "waiting" | "idle" | "failed";
export interface Span {
  from: number;
  /** Null: still going. */
  to: number | null;
  state: SpanState;
}
export interface Lane {
  id: string | null;
  name: string;
  spans: Span[];
  /** Earlier history exists but wasn't read. */
  truncated: boolean;
}

export const MAX_LANES = 200;
export const MAX_SPANS = 2000;

// ---------- from bb's events ----------

/** The event types that say when a thread works and waits; nothing else is read. */
export const TIMELINE_EVENTS = ["turn/started", "turn/completed", "system/thread/interrupted", "system/interaction/lifecycle", "system/permissionGrant/lifecycle", "system/userQuestion/lifecycle"] as const;

export interface TimelineEvent {
  seq: number;
  type: string;
  createdAt: number;
  turnId: string | null;
  data: Record<string, unknown>;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export function readEvent(v: unknown): TimelineEvent | null {
  if (!isObj(v) || typeof v.type !== "string" || typeof v.createdAt !== "number" || typeof v.seq !== "number") return null;
  const scope = isObj(v.scope) ? v.scope : {};
  return { seq: v.seq, type: v.type, createdAt: v.createdAt, turnId: text(scope.turnId), data: isObj(v.data) ? v.data : {} };
}

/**
 * The spans a thread's events describe, oldest first. `now` is what bb says of the thread at this
 * moment: when the events disagree with it (bb was restarted mid-turn), a turn left open ends at
 * the last event instead of running on forever.
 */
export function spansFromEvents(events: TimelineEvent[], now: { active: boolean; waiting: boolean; failed: boolean }): Span[] {
  const list = [...events].sort((a, b) => a.seq - b.seq);
  const spans: Span[] = [];
  const turns = new Set<string>();
  const pending = new Set<string>();
  let failed = false;
  let state: SpanState | null = null;
  let since = 0;
  const move = (at: number) => {
    const next: SpanState = pending.size ? "waiting" : turns.size ? "working" : failed ? "failed" : "idle";
    if (next === state) return;
    if (state !== null && at > since) spans.push({ from: since, to: at, state });
    state = next;
    since = at;
  };
  // History that starts mid-turn: the first turn event is its end, so it was working before it.
  const firstTurn = list.find((e) => e.type === "turn/started" || e.type === "turn/completed");
  if (firstTurn?.type === "turn/completed" && list[0].createdAt < firstTurn.createdAt) {
    turns.add(firstTurn.turnId ?? "");
    move(list[0].createdAt);
  }
  for (const e of list) {
    if (e.type === "turn/started") {
      turns.add(e.turnId ?? "");
      failed = false;
    } else if (e.type === "turn/completed") {
      if (e.turnId === null) turns.clear();
      else turns.delete(e.turnId);
      // A question the turn left open went with it.
      if (!turns.size) pending.clear();
      failed = e.data.status === "failed";
    } else if (e.type === "system/thread/interrupted") {
      turns.clear();
      pending.clear();
    } else {
      const interaction = isObj(e.data.interaction) ? e.data.interaction : null;
      const id = text(interaction?.id) ?? text(e.data.interactionId) ?? "";
      if ((interaction?.status ?? e.data.status) === "pending") pending.add(id);
      else pending.delete(id);
    }
    move(e.createdAt);
  }
  if (state === null) return [];
  const last = list[list.length - 1].createdAt;
  const open: SpanState = state;
  if (open === "waiting" && !now.waiting) pending.clear();
  if ((open === "working" || open === "waiting") && !now.active && !now.waiting) {
    turns.clear();
    failed = now.failed;
    move(last);
  } else if (open === "waiting" && !now.waiting) move(last);
  spans.push({ from: since, to: null, state });
  return spans;
}

// ---------- reading a card's own lanes ----------

const STATES: Record<string, SpanState> = {
  working: "working", active: "working", running: "working", busy: "working", work: "working", in_progress: "working",
  waiting: "waiting", blocked: "waiting", question: "waiting", approval: "waiting", waitingonyou: "waiting", "waiting on you": "waiting", needs_input: "waiting",
  idle: "idle", done: "idle", paused: "idle", completed: "idle", queued: "idle",
  failed: "failed", error: "failed", crashed: "failed", fail: "failed",
};

function readSpans(v: unknown, where: string, problems: string[]): Span[] {
  if (!Array.isArray(v)) {
    if (v !== undefined && v !== null && problems.length < 5) problems.push(`${where}: spans must be a list of {from, to, state}`);
    return [];
  }
  const out: Span[] = [];
  v.slice(0, MAX_SPANS).forEach((raw, k) => {
    const o = isObj(raw) ? raw : {};
    const from = readTime(o.from ?? o.start ?? o.startedAt);
    const rawTo = o.to ?? o.end ?? o.endedAt;
    const to = readTime(rawTo);
    const word = String(o.state ?? o.status ?? "working").toLowerCase();
    const state = STATES[word];
    const bad = from === null ? "needs from, a time" : rawTo !== undefined && rawTo !== null && to === null ? "to is not a time" : to !== null && to < from ? "ends before it starts" : !state ? `state "${word.slice(0, 30)}" must be working, waiting, idle or failed` : null;
    if (bad || from === null) {
      if (problems.length < 5) problems.push(`${where}, span ${k + 1}: ${bad}`);
      return;
    }
    out.push({ from, to, state });
  });
  return settle(out);
}

/** In order, with no two spans over the same moment: a later one ends the one before it, and an open one that isn't last ends at the next. */
export function settle(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    const last = out[out.length - 1];
    if (last && (last.to === null || last.to > s.from)) {
      if (last.state === s.state) {
        last.to = last.to === null || s.to === null ? null : Math.max(last.to, s.to);
        continue;
      }
      const tail = last.to;
      last.to = s.from;
      if (last.to <= last.from) out.pop();
      out.push({ ...s });
      // A wait inside a longer turn: the turn goes on after it.
      if (s.to !== null && (tail === null || tail > s.to)) out.push({ from: s.to, to: tail, state: last.state });
      continue;
    }
    if (last && last.state === s.state && last.to === s.from) last.to = s.to;
    else out.push({ ...s });
  }
  return out;
}

export function normalizeLanes(input: unknown): { lanes: Lane[]; hidden: number; unread: number; problems: string[] } {
  if (input === undefined || input === null) return { lanes: [], hidden: 0, unread: 0, problems: [] };
  let list: unknown[] | null = Array.isArray(input) ? input : null;
  if (!list && isObj(input)) {
    const inner = input.threads ?? input.lanes ?? input.items;
    if (Array.isArray(inner)) list = inner;
    else if (Array.isArray(input.spans)) list = [input];
    else if (Object.values(input).some(Array.isArray)) list = Object.entries(input).map(([name, spans]) => ({ name, spans }));
  }
  if (!list) return { lanes: [], hidden: 0, unread: 0, problems: ["needs a list of threads: [{name, spans: [{from, to, state}]}]"] };
  const problems: string[] = [];
  const lanes: Lane[] = [];
  // bb:threads marks the threads whose history it didn't read.
  const given = list.length;
  list = list.filter((r) => !(isObj(r) && r.unread === true));
  const unread = given - list.length;
  list.slice(0, MAX_LANES).forEach((raw, k) => {
    const o = isObj(raw) ? raw : {};
    const name = text(o.name) ?? text(o.title) ?? text(o.label) ?? text(o.id);
    if (!name) {
      if (problems.length < 5) problems.push(`thread ${k + 1} needs a name`);
      return;
    }
    lanes.push({ id: text(o.id) ?? text(o.threadId), name: name.slice(0, 300), spans: readSpans(o.spans, name.slice(0, 40), problems), truncated: o.truncated === true });
  });
  return { lanes, hidden: Math.max(0, list.length - MAX_LANES), unread, problems };
}

// ---------- what it adds up to ----------

export interface TimelineSummary {
  from: number;
  to: number;
  /** Something is still working or waiting, so the right edge is now. */
  live: boolean;
  /** Time at least one thread worked. */
  busy: number;
  /** The most threads working at once. */
  peak: number;
  longestWait: { ms: number; lane: string; open: boolean } | null;
  waited: number;
}

const DEFAULT_OPEN = (s: Span) => s.to === null && s.state !== "idle" && s.state !== "failed";

/** Null when no lane has anything to draw. The range ends now only while something works or waits. */
export function summarize(lanes: Lane[], now: number): TimelineSummary | null {
  const spans = lanes.flatMap((l) => l.spans);
  if (!spans.length) return null;
  const live = spans.some(DEFAULT_OPEN);
  const from = spans.reduce((m, s) => Math.min(m, s.from), Infinity);
  // A thread that ended idle or failed days ago doesn't stretch the range to now.
  const to = Math.max(live ? now : -Infinity, spans.reduce((m, s) => Math.max(m, s.to ?? s.from), -Infinity), from + 1000);
  const edges: [number, number][] = [];
  for (const s of spans) if (s.state === "working") edges.push([s.from, 1], [Math.max(s.from, s.to ?? now), -1]);
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let depth = 0;
  let peak = 0;
  let busy = 0;
  let since = 0;
  for (const [t, d] of edges) {
    if (depth > 0) busy += t - since;
    depth += d;
    since = t;
    peak = Math.max(peak, depth);
  }
  let longestWait: TimelineSummary["longestWait"] = null;
  let waited = 0;
  for (const l of lanes)
    for (const s of l.spans) {
      if (s.state !== "waiting") continue;
      const ms = Math.max(0, (s.to ?? now) - s.from);
      waited += ms;
      if (!longestWait || ms > longestWait.ms) longestWait = { ms, lane: l.name, open: s.to === null };
    }
  return { from, to, live, busy, peak, longestWait, waited };
}

/** Spans narrower than `minMs` join a neighbor of their own state across the sliver between them, so a lane with thousands of turns draws a few hundred boxes. Waits and failures are never swallowed. */
export function condense(spans: Span[], minMs: number): Span[] {
  const out: Span[] = [];
  let working: Span | null = null;
  for (const s of spans) {
    if (s.state === "idle") continue;
    if (s.state === "working" && working && working.to !== null && s.from - working.to < minMs) {
      working.to = s.to;
      continue;
    }
    const copy = { ...s };
    out.push(copy);
    working = s.state === "working" ? copy : null;
  }
  return out;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const STEPS = [MIN, 2 * MIN, 5 * MIN, 10 * MIN, 15 * MIN, 30 * MIN, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY, 14 * DAY, 30 * DAY, 91 * DAY];

/** Ticks on local clock boundaries, at most `max`, with their labels. */
export function timeTicks(from: number, to: number, max: number): { t: number; label: string }[] {
  const step = STEPS.find((s) => (to - from) / s <= max) ?? 365 * DAY;
  const d = new Date(from);
  if (step >= DAY) d.setHours(0, 0, 0, 0);
  else if (step >= HOUR) d.setHours(d.getHours() - (d.getHours() % (step / HOUR)), 0, 0, 0);
  else d.setMinutes(d.getMinutes() - (d.getMinutes() % (step / MIN)), 0, 0);
  const out: { t: number; label: string }[] = [];
  for (let guard = 0; guard < 400 && d.getTime() <= to; guard++) {
    const t = d.getTime();
    if (t >= from) {
      const midnight = d.getHours() === 0 && d.getMinutes() === 0;
      out.push({ t, label: step >= DAY || midnight ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : d.toLocaleTimeString("en-US", { hour: "numeric", minute: step < HOUR || d.getMinutes() ? "2-digit" : undefined }) });
    }
    if (step >= DAY) d.setDate(d.getDate() + Math.round(step / DAY));
    else d.setTime(t + step);
  }
  return out;
}

/** "45 s", "12 min", "2 h 5 min", "3 d 4 h". */
export function spanText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
  const h = Math.round(m / 60);
  return h % 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : `${h / 24} d`;
}

export const STATE_WORD: Record<SpanState, string> = { working: "Working", waiting: "Waiting on you", idle: "Idle", failed: "Failed" };

/** The lane's spans with the idle stretches between them filled in, open ends closed at `end`: what a pointer or the arrow keys can land on. */
export function withGaps(spans: Span[], end: number): (Span & { to: number; open: boolean })[] {
  const out: (Span & { to: number; open: boolean })[] = [];
  spans.forEach((s, k) => {
    const next = spans[k + 1];
    const to = Math.max(s.from, s.to ?? next?.from ?? end);
    if (to > s.from || s.state === "failed") out.push({ ...s, to, open: s.to === null && !next });
    if (next && next.from > to) out.push({ from: to, to: next.from, state: "idle", open: false });
  });
  return out;
}
