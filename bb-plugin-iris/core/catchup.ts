// CatchUp: what happened since the person last looked, in the order they need it. The rules for
// "last looked" live here too, so the server (bb:since) and the tests share them.
import { clockLabel, readWhen } from "./when";

export type CatchKind = "waiting" | "failed" | "landed" | "decided" | "finished" | "running";
/** Reading order: what needs the person, what went wrong, then what moved. */
export const CATCH_KINDS: readonly CatchKind[] = ["waiting", "failed", "landed", "decided", "finished", "running"];
export const CATCH_LABEL: Record<CatchKind, string> = { waiting: "Waiting on you", failed: "Failed", landed: "Landed", decided: "Decided", finished: "Finished", running: "Still running" };
/** Rows shown at first: a catch-up that lists everything is not one. */
export const CATCH_CAP: Record<CatchKind, number> = { waiting: 5, failed: 4, landed: 3, decided: 3, finished: 3, running: 3 };

export interface CatchItem {
  kind: CatchKind;
  title: string;
  detail: string | null;
  at: number | null;
  href: string | null;
  threadId: string | null;
}

export interface CatchSection {
  kind: CatchKind;
  items: CatchItem[];
}

export interface CatchModel {
  sections: CatchSection[];
  total: number;
  /** Items from before `since`, left out. */
  older: number;
  problems: string[];
}

const KIND_WORDS: Record<string, CatchKind> = {
  waiting: "waiting", question: "waiting", approval: "waiting", plan: "waiting", input: "waiting", blocked: "waiting", needs_you: "waiting", waiting_on_you: "waiting", ask: "waiting",
  failed: "failed", fail: "failed", failure: "failed", error: "failed", errored: "failed", broken: "failed", crashed: "failed",
  landed: "landed", merged: "landed", merge: "landed", commit: "landed", committed: "landed", pushed: "landed", shipped: "landed", released: "landed", release: "landed", deployed: "landed", pr: "landed",
  decided: "decided", decision: "decided", chose: "decided", choice: "decided",
  finished: "finished", done: "finished", completed: "finished", complete: "finished", succeeded: "finished", passed: "finished", idle: "finished",
  running: "running", working: "running", active: "running", in_progress: "running", started: "running", still_running: "running", pending: "running",
};

const MAX_ITEMS = 2000;
const THREAD = /^thr_[a-z0-9_-]{4,60}$/i;
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ").slice(0, max) : typeof v === "number" ? String(v) : null);

export function catchKind(v: unknown): CatchKind | null {
  return typeof v === "string" ? (KIND_WORDS[v.trim().toLowerCase().replace(/[\s-]+/g, "_")] ?? null) : null;
}

export const threadIdOf = (v: unknown): string | null => {
  const s = typeof v === "string" ? v.trim().replace(/^@?thread:/, "") : "";
  return THREAD.test(s) ? s : null;
};

/** The items prop (a list, or {items} from a file) as clean items, with what couldn't be read. */
export function readCatchItems(input: unknown, now: number): { items: CatchItem[]; problems: string[] } {
  const problems: string[] = [];
  if (input === undefined || input === null) return { items: [], problems };
  const o = rec(input);
  const list = o && Array.isArray(o.items) ? o.items : input;
  if (!Array.isArray(list)) return { items: [], problems: ["items needs a list of {kind, title}"] };
  const items: CatchItem[] = [];
  let untitled = 0;
  const odd = new Set<string>();
  for (const v of list.slice(0, MAX_ITEMS)) {
    const r = rec(v);
    const title = text(r?.title ?? r?.name ?? r?.subject ?? r?.text, 400);
    if (!r || !title) {
      untitled++;
      continue;
    }
    const raw = r.kind ?? r.type ?? r.status ?? r.state;
    const kind = catchKind(raw);
    if (!kind) {
      odd.add(typeof raw === "string" ? `"${raw.slice(0, 40)}"` : "nothing");
      continue;
    }
    const href = text(r.href ?? r.url ?? r.link, 2000);
    items.push({ kind, title, detail: text(r.detail ?? r.note ?? r.description, 600), at: readWhen(r.at ?? r.time ?? r.when ?? r.date, now), href: href && /^https:\/\//.test(href) ? href : null, threadId: threadIdOf(r.threadId ?? r.thread) });
  }
  if (untitled) problems.push(`${untitled} ${untitled === 1 ? "item has" : "items have"} no title`);
  if (odd.size) problems.push(`kind is ${[...odd].slice(0, 3).join(", ")}: use ${CATCH_KINDS.join(", ")}`);
  if (list.length > MAX_ITEMS) problems.push(`showing the first ${MAX_ITEMS.toLocaleString("en-US")} of ${list.length.toLocaleString("en-US")} items`);
  return { items, problems };
}

/**
 * The agent's items with bb's: for a thread both name, bb knows the state now and the agent has
 * the better words. The same title in the same section counts once.
 */
export function mergeCatch(given: readonly CatchItem[], live: readonly CatchItem[]): CatchItem[] {
  const liveOf = new Map(live.filter((i) => i.threadId).map((i) => [i.threadId as string, i]));
  const used = new Set<CatchItem>();
  const out: CatchItem[] = given.map((g) => {
    const l = g.threadId && g.kind !== "decided" && g.kind !== "landed" ? liveOf.get(g.threadId) : undefined;
    if (!l) return g;
    used.add(l);
    return { ...g, kind: l.kind, at: l.at ?? g.at };
  });
  const key = (i: CatchItem) => `${i.kind}\0${i.title.toLowerCase()}`;
  const seen = new Set(out.map(key));
  for (const l of live) if (!used.has(l) && !seen.has(key(l))) out.push(l);
  return out;
}

/** Items by section. Things that happened before `since` are left out; what waits or runs now always counts. */
export function catchSections(items: readonly CatchItem[], since: number | null, problems: string[] = []): CatchModel {
  const fresh = items.filter((i) => since === null || i.at === null || i.at >= since || i.kind === "waiting" || i.kind === "running");
  const sections = CATCH_KINDS.map((kind) => {
    const own = fresh.filter((i) => i.kind === kind);
    // The longest wait first; everything else newest first. An item without a time goes last.
    own.sort((a, b) => (kind === "waiting" ? (a.at ?? Infinity) - (b.at ?? Infinity) || 0 : (b.at ?? 0) - (a.at ?? 0)));
    return { kind, items: own };
  }).filter((s) => s.items.length);
  return { sections, total: fresh.length, older: items.length - fresh.length, problems };
}

/** "3 landed, 1 failed, 2 wait on you since 9:40 PM. 1 still running." */
export function catchSummary(m: CatchModel, since: number | null, now: number): string {
  const n = (k: CatchKind) => m.sections.find((s) => s.kind === k)?.items.length ?? 0;
  const waits = n("waiting");
  const moved = [n("landed") ? `${n("landed")} landed` : "", n("failed") ? `${n("failed")} failed` : "", n("decided") ? `${n("decided")} decided` : "", n("finished") ? `${n("finished")} finished` : "", waits ? `${waits} ${waits === 1 ? "waits" : "wait"} on you` : ""].filter(Boolean);
  const tail = since === null ? "" : ` since ${clockLabel(since, now)}`;
  const running = n("running") ? `${n("running")} still running` : "";
  if (!moved.length) return running ? `Nothing new${tail}, ${running}` : `Nothing new${tail}`;
  return `${moved.join(", ")}${tail}${running ? `. ${running[0].toUpperCase()}${running.slice(1)}` : ""}`;
}

// ---------- when the person last looked ----------

/** An absence this long starts a new visit. */
export const AWAY_MS = 60 * 60_000;
/** How far back a catch-up goes when nothing says when the person last looked. */
export const DEFAULT_LOOK_BACK_MS = 24 * 60 * 60_000;

/**
 * When the person last looked, from the traces they left (messages they sent, threads they
 * opened): the last trace before the latest absence of an hour or more. Traces from the visit they
 * are on now don't count, so a card they ask for in that visit still covers the time away.
 */
export function lastLooked(traces: readonly number[], now: number): number | null {
  const sorted = traces.filter((t) => Number.isFinite(t) && t > 0 && t <= now).sort((a, b) => b - a);
  let later = now;
  for (const t of sorted) {
    if (later - t >= AWAY_MS) return t;
    later = t;
  }
  return null;
}

/** The since prop: null for "last-visit", an instant, or an error in words. */
export function readSince(v: unknown, now: number): { ok: true; at: number | null } | { ok: false; error: string } {
  if (v === undefined || v === null || v === "") return { ok: true, at: null };
  if (typeof v === "string" && /^(last[- _]?(visit|look(ed)?|seen))$/i.test(v.trim())) return { ok: true, at: null };
  const at = readWhen(v, now);
  if (at === null) return { ok: false, error: `since "${String(v).slice(0, 60)}" is not a time: use "last-visit", an ISO time, "21:40", "yesterday" or "2h"` };
  return at > now ? { ok: false, error: `since "${String(v).slice(0, 60)}" is in the future` } : { ok: true, at };
}
