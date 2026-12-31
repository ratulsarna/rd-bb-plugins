// UsageLimits' model: a plan's usage windows (five hours, a week) as bb reports them or as given,
// and whether the current pace fits the window. The pace is judged only when the window's length
// is known and enough of it has passed; otherwise nothing is said about it.
import { formatSpan } from "./budget";
import { readTime } from "./thread-status";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export interface UsageWindow {
  provider: string;
  plan: string | null;
  label: string;
  /** Percent of the window used; may pass 100. */
  used: number;
  resetsAt: number | null;
  /** How long the window lasts, when it says. */
  windowMs: number | null;
  spent: number | null;
  limit: number | null;
}

export interface UsageGroup {
  provider: string;
  plan: string | null;
  windows: UsageWindow[];
}

export type PaceVerdict = { kind: "out"; at: number; before: number } | { kind: "fits"; projected: number } | { kind: "tight" };

const num = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string" || !v.trim() || v.length > 40) return null;
  const n = Number(v.trim().replace(/[%$,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, 120) : null);
const first = (o: Record<string, unknown>, keys: string[]): unknown => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};

const NAMES: Record<string, string> = { "claude-code": "Claude Code", claude: "Claude", anthropic: "Anthropic", codex: "Codex", openai: "OpenAI", gemini: "Gemini", copilot: "Copilot", cursor: "Cursor" };
/** "claude-code" as "Claude Code"; a name that is already written out stays. */
export function providerName(id: string): string {
  const known = NAMES[id.toLowerCase()];
  if (known) return known;
  // bb names agents it reaches over ACP "acp-<agent>"; the person knows only the agent.
  const acp = /^acp[-_](.+)$/i.exec(id);
  if (acp) return providerName(acp[1]);
  if (/[A-Z\s]/.test(id)) return id;
  return id.split(/[-_]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ") || id;
}

const WORDS: [RegExp, number][] = [
  [/\bhour(ly)?\b/i, HOUR],
  [/\b(daily|day)\b/i, DAY],
  [/\b(weekly|week)\b/i, 7 * DAY],
];
/** A window's length from "5h", "5-hour limit", "7 days" or "Weekly"; null when the words don't say. */
export function windowLength(v: unknown, provider = ""): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? v * 60_000 : null;
  const t = str(v);
  if (!t) return null;
  const m = /(\d{1,4}(?:\.\d{1,2})?)[\s-]?(m|min|minutes?|h|hr|hours?|d|days?|w|weeks?)\b/i.exec(t);
  if (m) {
    const u = m[2][0].toLowerCase();
    const n = Number(m[1]) * (u === "m" ? 60_000 : u === "h" ? HOUR : u === "d" ? DAY : 7 * DAY);
    return n > 0 ? n : null;
  }
  // Claude names its five-hour window a session; no other provider's session length is known here.
  if (/\bsession\b/i.test(t) && /claude|anthropic/i.test(provider)) return 5 * HOUR;
  for (const [re, ms] of WORDS) if (re.test(t)) return ms;
  return null;
}

function rowsOf(input: unknown): { rows: Record<string, unknown>[]; error: string | null } {
  const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  if (Array.isArray(input)) return { rows: input.map((r) => (obj(r) ? r : {})), error: null };
  if (obj(input)) {
    for (const k of ["items", "windows", "limits", "usage"]) if (Array.isArray(input[k])) return { rows: (input[k] as unknown[]).map((r) => ({ provider: input.provider, plan: input.plan ?? input.planLabel, ...(obj(r) ? r : {}) })), error: null };
    // One window, or bb's own answer: {claude: {planLabel, windows: [...]}}.
    if (first(input, ["usedPercent", "percent", "used"]) !== undefined) return { rows: [input], error: null };
    const rows: Record<string, unknown>[] = [];
    for (const [provider, entry] of Object.entries(input)) {
      if (!obj(entry)) continue;
      const windows = Array.isArray(entry.windows) ? entry.windows : first(entry, ["usedPercent", "percent", "used"]) !== undefined ? [entry] : [];
      for (const w of windows) if (obj(w)) rows.push({ provider, plan: entry.planLabel ?? entry.plan, ...w });
    }
    if (rows.length) return { rows, error: null };
  }
  return { rows: [], error: "needs a list of windows: [{provider, label, usedPercent, resetsAt}]" };
}

export const MAX_WINDOWS = 200;

export function normalizeUsage(input: unknown): { groups: UsageGroup[]; problems: string[]; count: number } {
  if (input === undefined || input === null) return { groups: [], problems: [], count: 0 };
  const { rows, error } = rowsOf(input);
  const problems: string[] = error ? [error] : [];
  const groups = new Map<string, UsageGroup>();
  let count = 0;
  rows.forEach((o, k) => {
    const spent = num(first(o, ["spentUsd", "spent"]));
    const limit = num(first(o, ["limitUsd", "limit", "max", "cap"]));
    const amount = num(o.used);
    let used = num(first(o, ["usedPercent", "used_percent", "percent", "pct", "utilization"]));
    if (used === null && num(first(o, ["remainingPercent", "percentLeft"])) !== null) used = 100 - (num(first(o, ["remainingPercent", "percentLeft"])) as number);
    if (used === null && amount !== null) used = limit !== null && limit > 0 ? (amount / limit) * 100 : amount;
    if (used === null && spent !== null && limit) used = (spent / limit) * 100;
    const label = str(first(o, ["label", "name", "title", "window"])) ?? "Usage";
    if (used === null) {
      if (problems.length < 5) problems.push(`window ${k + 1} (${label}) needs usedPercent, 0 to 100`);
      return;
    }
    const provider = str(first(o, ["provider", "account", "service"])) ?? "";
    const plan = str(first(o, ["plan", "planLabel"]));
    const resetRaw = first(o, ["resetsAt", "resets_at", "resetAt", "reset", "resets"]);
    const resetsAt = readTime(resetRaw);
    if (resetRaw !== undefined && resetsAt === null && problems.length < 5) problems.push(`window ${k + 1} (${label}): resetsAt "${String(resetRaw).slice(0, 40)}" is not a time`);
    if (count++ >= MAX_WINDOWS) return;
    const key = `${provider}\0${plan ?? ""}`;
    const g = groups.get(key) ?? { provider: provider ? providerName(provider) : "", plan, windows: [] };
    groups.set(key, g);
    g.windows.push({ provider, plan, label, used: Math.max(0, used), resetsAt, windowMs: windowLength(first(o, ["window", "windowMinutes", "duration"]), provider) ?? windowLength(label, provider), spent, limit: spent !== null ? limit : null });
  });
  return { groups: [...groups.values()], problems, count };
}

/** Share of the window that has passed, or null when its length or reset isn't known or can't be right. */
export function elapsedShare(w: UsageWindow, now: number): number | null {
  if (w.resetsAt === null || w.windowMs === null) return null;
  const left = w.resetsAt - now;
  // A reset further off than the window is long means the length was read wrong.
  if (left <= 0 || left > w.windowMs * 1.02) return null;
  return Math.max(0, 1 - left / w.windowMs);
}

/** Least of a window that must have passed, and least used, before its pace says anything. */
export const MIN_ELAPSED = 0.1;
export const MIN_USED = 3;

/** Whether use at the window's average pace so far lasts to the reset. Null: too early, or not known. */
export function paceOf(w: UsageWindow, now: number): PaceVerdict | null {
  const share = elapsedShare(w, now);
  if (share === null || share < MIN_ELAPSED || w.used < MIN_USED || w.used >= 100) return null;
  const passed = share * (w.windowMs as number);
  const at = now + ((100 - w.used) / w.used) * passed;
  const before = (w.resetsAt as number) - at;
  const margin = (w.windowMs as number) * 0.02;
  if (before > margin) return { kind: "out", at, before };
  if (before > -margin) return { kind: "tight" };
  return { kind: "fits", projected: Math.round(w.used / share) };
}

export function paceText(p: PaceVerdict): string {
  if (p.kind === "out") return `At this pace it runs out ${formatSpan(p.before)} before the reset`;
  if (p.kind === "tight") return "At this pace it just about lasts to the reset";
  return `At this pace about ${p.projected}% is used by the reset`;
}

/** Time to the reset: "4 days", "2 h 14 min", and "6:05" in the last ten minutes. */
export function countdown(ms: number): string {
  if (ms <= 0) return "now";
  if (ms < 10 * 60_000) {
    const s = Math.ceil(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }
  const m = Math.ceil(ms / 60_000);
  if (m < 60) return `${m} min`;
  if (m < 24 * 60) return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
  const h = Math.floor(m / 60);
  return h % 24 && h < 96 ? `${Math.floor(h / 24)} d ${h % 24} h` : Math.round(h / 24) === 1 ? "1 day" : `${Math.round(h / 24)} days`;
}
