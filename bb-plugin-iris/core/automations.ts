// Automations: scheduled jobs in the shapes tools print. `bb automation list --json` (and its
// runs), crontab text, Kubernetes CronJobs, {crons: [{path, schedule}]}, or rows written out. The
// schedule reads in plain words through the Cron logic, which also gives the next run when the
// tool doesn't.
import { pipelineStatus } from "./pipeline";
import { threadIdOf } from "./catchup";
import { type Cron, describeCron, localZone, nextRuns, parseCron, resolveZone } from "./time";
import { clock12, clockLabel, readSpan, readWhen, spanText } from "./when";

export type RunStatus = "passed" | "failed" | "running" | "skipped" | "unknown";
export const RUN_LABEL: Record<RunStatus, string> = { passed: "Succeeded", failed: "Failed", running: "Running", skipped: "Skipped", unknown: "Ran" };

export interface AutomationRun {
  at: number | null;
  status: RunStatus;
  durationMs: number | null;
  /** The error, or why it was skipped. */
  note: string | null;
  url: string | null;
  threadId: string | null;
}

export interface Automation {
  name: string;
  project: string | null;
  enabled: boolean;
  /** The schedule in plain words; null when the row has none. */
  schedule: string | null;
  /** As written, when the words don't already say it. */
  source: string | null;
  /** The schedule's zone when it isn't this machine's. */
  zone: string | null;
  next: number | null;
  /** The next run was due and hasn't happened as far as this data knows. */
  overdue: boolean;
  last: AutomationRun | null;
  /** Oldest first. */
  runs: AutomationRun[];
}

export const MAX_AUTOMATIONS = 500;
/** Runs kept per job. */
export const MAX_RUNS = 60;
const OVERDUE_MS = 90_000;

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown, max = 200): string | null => (typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ").slice(0, max) : null);
const first = (o: Record<string, unknown>, keys: string[]): unknown => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};
const https = (v: unknown): string | null => (typeof v === "string" && /^https:\/\//.test(v.trim()) ? v.trim() : null);

function runStatus(o: Record<string, unknown>): RunStatus {
  const word = first(o, ["status", "state", "result", "outcome", "ok", "success"]);
  // GitHub's status "completed" says a run ended, not how.
  const s = String(word).toLowerCase() === "completed" && !o.conclusion ? "unknown" : pipelineStatus(word, o.conclusion);
  if (s === "passed" || s === "failed" || s === "running" || s === "skipped") return s;
  if (s === "queued") return "running";
  if (s === "cancelled") return "skipped";
  const exit = first(o, ["exitCode", "exit_code", "code"]);
  if (typeof exit === "number") return exit === 0 ? "passed" : "failed";
  return text(o.error) ? "failed" : "unknown";
}

function readRun(v: unknown, now: number): AutomationRun | null {
  if (typeof v === "string" || typeof v === "boolean") {
    const status = runStatus({ status: v });
    if (status !== "unknown") return { at: null, status, durationMs: null, note: null, url: null, threadId: null };
  }
  const o = rec(v) ?? (typeof v === "number" || typeof v === "string" ? { at: v } : null);
  if (!o) return null;
  const r = o as Record<string, unknown>;
  const at = readWhen(first(r, ["startedAt", "started_at", "started", "at", "time", "t", "date", "scheduledFor", "createdAt", "created_at"]), now);
  const end = readWhen(first(r, ["finishedAt", "finished_at", "completedAt", "completed_at", "endedAt"]), now);
  const seconds = first(r, ["durationSeconds", "seconds"]);
  const given = typeof seconds === "number" ? seconds * 1000 : readSpan(first(r, ["durationMs", "duration_ms", "duration", "ms", "took"]));
  return {
    at: at ?? end,
    status: runStatus(r),
    durationMs: given ?? (at !== null && end !== null && end >= at ? end - at : null),
    note: text(first(r, ["error", "skipReason", "skip_reason", "message", "note"]), 600),
    url: https(first(r, ["url", "href", "html_url"])),
    threadId: threadIdOf(first(r, ["threadId", "thread"])),
  };
}

function readRuns(v: unknown, now: number): AutomationRun[] {
  const list = Array.isArray(v) ? v : Array.isArray(rec(v)?.runs) ? (rec(v)?.runs as unknown[]) : [];
  const runs = list.map((r) => readRun(r, now)).filter((r): r is AutomationRun => r !== null);
  // Dated runs go oldest first; undated ones keep the order they were written in.
  if (runs.some((r) => r.at !== null)) runs.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  return runs.slice(-MAX_RUNS);
}

const CRONLIKE = /^(@[a-z]+|[\d*?][\d*?,\-/]*(\s+[\w*?,\-/#]+){4,6})$/i;

interface Schedule {
  words: string | null;
  source: string | null;
  cron: Cron | null;
  everyMs: number | null;
  once: number | null;
  zone: string | null;
  problem: string | null;
}

/** The schedule from whatever field the tool uses for it. */
function readSchedule(o: Record<string, unknown>, now: number, fallbackZone: string | null): Schedule {
  const out: Schedule = { words: null, source: null, cron: null, everyMs: null, once: null, zone: null, problem: null };
  const nested = rec(o.trigger) ?? rec(o.schedule) ?? {};
  const get = (keys: string[]) => first(o, keys) ?? first(nested, keys);
  const zoneText = get(["tz", "timezone", "timeZone", "time_zone"]);
  const named = zoneText === undefined ? null : resolveZone(zoneText);
  if (zoneText !== undefined && !named) out.problem = `"${String(zoneText).slice(0, 40)}" is not a time zone`;
  out.zone = named ?? fallbackZone;
  const every = get(["every", "interval", "intervalMs", "everyMs"]);
  const everySeconds = get(["intervalSeconds", "everySeconds"]);
  const once = get(["runAt", "once", "run_at"]);
  let expr = text(first(o, ["cron", "expr", "expression", "cronExpression", "cron_expression"])) ?? text(o.schedule) ?? text(first(nested, ["cron", "expr", "expression", "cronExpression"])) ?? text(o.trigger);
  if (expr) {
    // CRON_TZ=Europe/Paris 0 9 * * *, cron(0 9 * * ? *) and rate(5 minutes) are common spellings.
    const tz = /^(?:CRON_)?TZ=(\S+)\s+(.+)$/.exec(expr);
    if (tz) {
      out.zone = resolveZone(tz[1]) ?? out.zone;
      expr = tz[2];
    }
    const aws = /^(cron|rate)\((.+)\)$/i.exec(expr);
    if (aws && aws[1].toLowerCase() === "rate") return withEvery(out, readSpan(aws[2]), expr);
    if (aws) expr = aws[2].trim().replace(/^((?:\S+\s+){4}\S+)\s+\*$/, "$1");
    out.source = expr;
    if (!CRONLIKE.test(expr)) {
      const every = /^every\s+(.+)$/i.exec(expr);
      const span = every ? readSpan(every[1]) : null;
      if (span) return withEvery(out, span, expr);
      out.words = expr;
      out.source = null;
      return out;
    }
    const { cron, error } = parseCron(expr);
    out.cron = cron;
    // Beside a name, "At 03:00" leaves the day open.
    if (cron) out.words = describeCron(cron).replace(/^At (?=\d\d:\d\d(, \d\d:\d\d)*( and \d\d:\d\d)?$)/, "Every day at ").replace(/\b(\d\d):(\d\d)\b/g, (_, h: string, m: string) => clock12(Number(h), Number(m)));
    else {
      out.words = expr;
      out.source = null;
      out.problem ??= error;
    }
    return out;
  }
  if (typeof everySeconds === "number") return withEvery(out, everySeconds * 1000, null);
  if (every !== undefined) {
    const span = readSpan(every);
    if (span) return withEvery(out, span, null);
    out.words = text(every) ? `Every ${text(every)}` : null;
    return out;
  }
  const at = readWhen(once, now);
  if (at !== null) {
    out.once = at;
    out.words = `Once, ${clockLabel(at, now)}`;
    out.zone = null;
  }
  return out;
}

function withEvery(out: Schedule, ms: number | null, source: string | null): Schedule {
  if (!ms) return { ...out, words: source };
  return { ...out, everyMs: ms, words: `Every ${spanText(ms)}`, source: null, zone: null };
}

// A cron's next run is the same until it passes, so a list that redraws every few seconds works it out once.
const nextCache = new Map<string, { from: number; next: number | null }>();
function nextOf(cron: Cron, zone: string, now: number): number | null {
  const key = `${cron.source}\0${zone}`;
  const hit = nextCache.get(key);
  if (hit && hit.from <= now && (hit.next === null || now < hit.next)) return hit.next;
  const next = nextRuns(cron, now, 1, zone)[0] ?? null;
  if (nextCache.size > 1000) nextCache.clear();
  nextCache.set(key, { from: now, next });
  return next;
}

function readAutomation(v: unknown, now: number, zone: string | null, key?: string, live = true): { item: Automation; problem: string | null } | null {
  let o = typeof v === "string" ? ({ schedule: v } as Record<string, unknown>) : rec(v);
  if (!o) return null;
  // bb's overview wraps each automation with its project.
  const wrapped = rec(o.automation);
  if (wrapped) o = { ...wrapped, project: text(rec(o.project)?.name) ?? o.project, runs: o.runs ?? wrapped.runs };
  // A Kubernetes CronJob: metadata.name, spec.schedule, status.lastScheduleTime.
  const spec = rec(o.spec);
  const meta = rec(o.metadata);
  if (spec && meta) {
    const st = rec(o.status) ?? {};
    const last = st.lastScheduleTime;
    const good = readWhen(st.lastSuccessfulTime, now);
    const started = readWhen(last, now);
    o = { name: meta.name, project: meta.namespace, schedule: spec.schedule, timeZone: spec.timeZone, suspend: spec.suspend, lastRun: last, lastStatus: Array.isArray(st.active) && st.active.length ? "running" : good !== null && started !== null && good >= started ? "passed" : undefined };
  }
  const name = text(first(o, ["name", "title", "label", "job"])) ?? text(key) ?? text(first(o, ["path", "unit", "command", "id"]));
  if (!name) return null;
  const s = readSchedule(o, now, zone);
  const enabled = !(o.enabled === false || o.active === false || o.paused === true || o.suspend === true || o.suspended === true || o.disabled === true || /^(paused|disabled|suspended)$/i.test(String(o.status ?? o.state ?? "")));
  const runs = readRuns(first(o, ["runs", "history", "recentRuns", "executions"]), now);
  const lastRaw = first(o, ["lastRun", "last_run", "last"]);
  const lastAt = readWhen(first(o, ["lastRunAt", "last_run_at", "lastRunTime"]) ?? (rec(lastRaw) ? undefined : lastRaw), now);
  const lastStatus = first(o, ["lastRunStatus", "lastStatus", "last_status", "lastResult"]) ?? (typeof lastRaw === "string" && pipelineStatus(lastRaw) ? lastRaw : undefined);
  const lastError = text(first(o, ["lastError", "last_error"]), 600);
  let last: AutomationRun | null = runs[runs.length - 1] ?? null;
  const newest = rec(lastRaw) ? readRun(lastRaw, now) : null;
  if (newest && (last === null || (newest.at ?? 0) > (last.at ?? 0))) last = newest;
  if (lastAt !== null || lastStatus !== undefined) {
    const said: AutomationRun = { at: lastAt, status: runStatus({ status: lastStatus, error: lastError }), durationMs: null, note: lastError, url: null, threadId: threadIdOf(o.lastRunThreadId) };
    // The tool's own word on the last run wins, unless a listed run is newer; the run's details fill it in.
    if (last === null || (said.at ?? Infinity) >= (last.at ?? 0)) last = last ? { ...last, at: said.at ?? last.at, status: said.status === "unknown" ? last.status : said.status, note: said.note ?? last.note, threadId: said.threadId ?? last.threadId } : said;
  }
  let next = enabled ? readWhen(first(o, ["nextRunAt", "next_run_at", "nextRun", "next_run", "next", "nextInvocation"]), now) : null;
  const overdue = live && next !== null && now - next > OVERDUE_MS && last?.status !== "running" && !(last?.at != null && last.at >= next);
  // A stored time that passed and ran is old news: the schedule knows the one after it.
  if (enabled && !overdue && (next === null || next < now - OVERDUE_MS)) {
    next = s.cron ? nextOf(s.cron, s.zone ?? "UTC", now) : s.everyMs && last?.at ? (last.at + s.everyMs > now ? last.at + s.everyMs : null) : s.once !== null && s.once > now ? s.once : null;
  }
  const project = text(o.project) ?? text(rec(o.project)?.name) ?? text(o.projectName);
  const broken = text(o.problem) ? `${name}: bb can't read this automation's stored data` : null;
  return {
    item: { name, project, enabled, schedule: s.words, source: s.source, zone: s.cron ? s.zone : null, next, overdue, last, runs },
    problem: broken ?? (s.problem ? `${name}: ${s.problem}` : null),
  };
}

/** crontab text: five fields (or a macro) and the command; comments name the job under them. */
function readCrontab(source: string): unknown[] {
  const out: unknown[] = [];
  let comment: string | null = null;
  let tz: string | undefined;
  for (const raw of source.split(/\r?\n/).slice(0, 5000)) {
    const line = raw.trim();
    if (!line) {
      comment = null;
      continue;
    }
    if (line.startsWith("#")) {
      comment = line.replace(/^#+\s*/, "") || null;
      continue;
    }
    const env = /^(?:CRON_)?TZ\s*=\s*"?([^"\s]+)"?$/.exec(line);
    if (env) tz = env[1];
    const m = /^(@[a-z]+|(?:[\d*?][\d*,\-/?]*)(?:\s+[\w*,\-/?]+){4})\s+(.+)$/i.exec(line);
    if (m) out.push({ name: comment ?? m[2], schedule: m[1], ...(tz ? { tz } : {}) });
    comment = null;
  }
  return out;
}

const LIST_KEYS = ["automations", "jobs", "crons", "schedules", "items", "tasks", "timers", "workflows"];

/** Every accepted form of the items prop, the next to run first, paused ones last. */
export function readAutomations(input: unknown, opts: { now: number; tz?: unknown; /** False for data pasted into a card: its next runs pass without anything being late. */ live?: boolean }): { items: Automation[]; problems: string[] } {
  const { now } = opts;
  if (input === undefined || input === null) return { items: [], problems: [] };
  const problems: string[] = [];
  const zone = opts.tz === undefined ? "UTC" : resolveZone(opts.tz);
  if (!zone) problems.push(`tz "${String(opts.tz).slice(0, 40)}" is not a time zone`);
  let v = input;
  if (typeof v === "string") {
    const t = v.trim();
    if (/^[[{]/.test(t)) {
      try {
        v = JSON.parse(t);
      } catch {
        return { items: [], problems: ["the text looks like JSON but doesn't parse"] };
      }
    } else {
      v = readCrontab(t);
      if (t && !(v as unknown[]).length) return { items: [], problems: ["no crontab lines found: each needs five fields and a command"] };
    }
  }
  let entries: [string | undefined, unknown][];
  if (Array.isArray(v)) entries = v.map((x) => [undefined, x]);
  else {
    const o = rec(v);
    const key = o ? LIST_KEYS.find((k) => Array.isArray(o[k])) : undefined;
    if (!o) return { items: [], problems: ["items needs a list of {name, schedule}"] };
    if (key) entries = (o[key] as unknown[]).map((x) => [undefined, x]);
    else if (o.name !== undefined || o.schedule !== undefined || o.cron !== undefined) entries = [[undefined, o]];
    // {nightly: "0 3 * * *", weekly: {schedule: "@weekly"}}
    else entries = Object.entries(o).filter(([, x]) => typeof x === "string" || rec(x));
  }
  if (entries.length > MAX_AUTOMATIONS) problems.push(`showing the first ${MAX_AUTOMATIONS} of ${entries.length.toLocaleString("en-US")} jobs`);
  const items: Automation[] = [];
  let unnamed = 0;
  for (const [key, x] of entries.slice(0, MAX_AUTOMATIONS)) {
    const r = readAutomation(x, now, zone, key, opts.live !== false);
    if (!r) unnamed++;
    else {
      items.push(r.item);
      if (r.problem) problems.push(r.problem);
    }
  }
  if (unnamed) problems.push(`${unnamed} ${unnamed === 1 ? "job has" : "jobs have"} no name`);
  const rank = (a: Automation) => (!a.enabled ? 2 : a.next === null && a.last?.status !== "running" ? 1 : 0);
  const when = (a: Automation) => (a.last?.status === "running" ? 0 : (a.next ?? Infinity));
  items.sort((a, b) => rank(a) - rank(b) || (when(a) === when(b) ? 0 : when(a) - when(b)));
  return { items, problems };
}

/** The zone to name beside a schedule: only when it isn't the reader's own. */
export function foreignZone(zone: string | null): string | null {
  return zone && zone !== localZone() ? zone : null;
}

/** "6 scheduled, 1 failed last time, 1 overdue, 2 paused". */
export function automationsRollup(items: readonly Automation[]): string {
  const on = items.filter((a) => a.enabled);
  const running = on.filter((a) => a.last?.status === "running").length;
  const failed = on.filter((a) => a.last?.status === "failed").length;
  const overdue = on.filter((a) => a.overdue).length;
  const paused = items.length - on.length;
  return [on.length ? `${on.length} scheduled` : "", running ? `${running} running` : "", failed ? `${failed} failed last time` : "", overdue ? `${overdue} overdue` : "", paused ? `${paused} paused` : ""].filter(Boolean).join(", ");
}

/** The recent runs in words, for the strip's name: "12 recent runs, 1 failed, usually 41 s". */
export function runsText(runs: readonly AutomationRun[]): string {
  const failed = runs.filter((r) => r.status === "failed").length;
  const skipped = runs.filter((r) => r.status === "skipped").length;
  const times = runs.map((r) => r.durationMs).filter((d): d is number => d !== null).sort((a, b) => a - b);
  const mid = times.length ? times[Math.floor((times.length - 1) / 2)] : null;
  return [`${runs.length} recent ${runs.length === 1 ? "run" : "runs"}`, failed ? `${failed} failed` : "", skipped ? `${skipped} skipped` : "", mid !== null ? `usually ${durationText(mid)}` : ""].filter(Boolean).join(", ");
}

/** A run's length: "0.4 s", "41 s", "1 min 20 s", "2 h 5 min". */
export function durationText(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1).replace(/\.0$/, "")} s`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  if (s < 600 && s % 60) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return spanText(ms);
}
