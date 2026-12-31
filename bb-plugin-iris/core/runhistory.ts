// RunHistory: one job, or several, run after run. Reads `gh run list --json ...` output, rows,
// JSON Lines a job appends to, bare results, and {job: runs} maps. Works out the streak, the
// success rate over the runs shown, where a job broke and what changed there. A result it doesn't
// know is unknown, never passed; canceled, skipped and running runs neither break nor extend a streak.

import { type Obj, field, isObj, readWhen, textOf } from "./proof";

export type RunResult = "passed" | "failed" | "canceled" | "skipped" | "running" | "unknown";

export interface Run {
  label: string;
  result: RunResult;
  at?: number;
  ms?: number;
  /** A short commit id. */
  commit?: string;
  /** What changed, in words. */
  note?: string;
  url?: string;
  branch?: string;
  /** What the run said when it failed. */
  message?: string;
}

export interface JobHistory {
  name: string;
  /** Oldest first, at most `limit`. */
  runs: Run[];
  /** Older runs left out of `runs`. */
  hidden: number;
  /** The last settled result (passed or failed), or null when none settled. */
  state: "passed" | "failed" | null;
  /** How many settled runs in a row ended in `state`. */
  streak: number;
  /** True when the streak reaches back to the first run known, so it may be longer. */
  open: boolean;
  passed: number;
  failed: number;
  /** passed / (passed + failed) over `runs`, or null when none settled. */
  rate: number | null;
  /** Index in `runs` of the run that broke the job: the start of the failing streak, else the latest break. Null when it never broke in view. */
  broke: number | null;
  /** Index of the run that fixed the latest break, when the job passes again. */
  fixed: number | null;
  /** Index of the last pass before `broke`. */
  lastGood: number | null;
  /** The middle duration of the passed runs (of all timed ones when none passed). */
  typicalMs: number | null;
}

export interface RunsModel {
  jobs: JobHistory[];
  problems: string[];
}

export const DEFAULT_RUNS = 30;
export const MAX_RUNS = 100;

/** The result a word, flag or exit code means. */
export function readResult(v: unknown): RunResult {
  if (v === true) return "passed";
  if (v === false) return "failed";
  const t = (textOf(v) ?? "").toLowerCase().replace(/[\s-]+/g, "_");
  if (/^(pass(ed|es)?|success(ful)?|succeeded|ok|green|done|complete|completed|good|✓|✔|✅|p|\.)$/.test(t)) return "passed";
  if (/^(fail(ed|ure|s)?|error(ed)?|broken|red|timed_?out|timeout|startup_failure|crash(ed)?|bad|✗|✘|❌|x|f)$/.test(t)) return "failed";
  if (/^(cancell?ed|aborted|stopped|killed|stale)$/.test(t)) return "canceled";
  if (/^(skip(ped)?|neutral|s|-)$/.test(t)) return "skipped";
  if (/^(running|in_progress|queued|pending|waiting|requested|started|active|action_required)$/.test(t)) return "running";
  return "unknown";
}

const UNIT: Record<string, number> = { ms: 1, s: 1000, sec: 1000, secs: 1000, second: 1000, seconds: 1000, m: 60_000, min: 60_000, mins: 60_000, minute: 60_000, minutes: 60_000, h: 3_600_000, hr: 3_600_000, hrs: 3_600_000, hour: 3_600_000, hours: 3_600_000 };

/** Milliseconds from a number (already ms), "4m 12s", "1.5 h" or "01:04:12". */
export function readMs(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : undefined;
  const s = textOf(v)?.toLowerCase();
  if (!s) return undefined;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  if (/^\d+(:\d{1,2}){1,2}(\.\d+)?$/.test(s)) return s.split(":").reduce((t, p) => t * 60 + Number(p), 0) * 1000;
  let total = 0;
  const rest = s.replace(/(\d+(?:\.\d+)?)\s*([a-z]+)/g, (all, n: string, u: string) => (UNIT[u] ? ((total += Number(n) * UNIT[u]), "") : all));
  return total && !/[a-z\d]/.test(rest) ? total : undefined;
}

function duration(o: Obj, result: RunResult): number | undefined {
  const direct = readMs(field(o, "durationMs", "ms", "duration", "elapsed", "took"));
  if (direct !== undefined) return direct;
  const secs = Number(field(o, "seconds", "durationSeconds", "duration_s", "secs"));
  if (Number.isFinite(secs) && secs >= 0) return secs * 1000;
  if (result === "running" || result === "skipped") return undefined;
  // gh prints no duration: its last update is when a finished run ended.
  const from = readWhen(field(o, "startedAt", "started", "start", "createdAt"));
  const to = readWhen(field(o, "completedAt", "finishedAt", "endedAt", "end", "updatedAt"));
  return from?.exact === "time" && to?.exact === "time" && to.at >= from.at ? to.at - from.at : undefined;
}

const short = (sha: string) => (/^[0-9a-f]{12,40}$/i.test(sha) ? sha.slice(0, 7) : sha);

function readRun(row: unknown, k: number): Run & { job?: string; order?: number; raw?: string } {
  if (!isObj(row)) {
    const result = readResult(row);
    return { label: `#${k + 1}`, result, ...(result === "unknown" ? { raw: textOf(row) ?? "" } : {}) };
  }
  const conclusion = textOf(row.conclusion);
  const code = field(row, "exitCode", "exit_code", "exit", "code");
  const status = field(row, "status", "state");
  // GitHub's status "completed" says a run ended, not how: its conclusion says that.
  const said = conclusion ?? field(row, "result", "outcome", "passed", "ok", "success") ?? (String(status).toLowerCase() === "completed" ? undefined : status);
  const result = said !== undefined ? readResult(said) : code !== undefined && Number.isFinite(Number(code)) ? (Number(code) === 0 ? "passed" : "failed") : "unknown";
  const when = readWhen(field(row, "startedAt", "at", "date", "time", "timestamp", "ts", "createdAt", "started", "finishedAt"));
  const number = Number(field(row, "number", "run_number", "build"));
  const named = textOf(field(row, "label", "run", "run_id"));
  const sha = textOf(field(row, "headSha", "commit", "sha", "head_sha", "revision"));
  const url = textOf(field(row, "url", "html_url", "link", "href"));
  const note = textOf(field(row, "note", "change", "changed", "displayTitle", "display_title", "title", "subject"));
  const message = textOf(field(row, "message", "error", "reason", "failure"));
  const branch = textOf(field(row, "headBranch", "branch", "head_branch"));
  const ms = duration(row, result);
  const job = textOf(field(row, "job", "workflowName", "workflow", "suite", "task"));
  const ghName = row.conclusion !== undefined || row.headSha !== undefined ? textOf(row.name) : undefined;
  return {
    label: named ?? (Number.isFinite(number) ? `#${number}` : `#${k + 1}`),
    result,
    ...(when ? { at: when.at } : {}),
    ...(ms !== undefined ? { ms } : {}),
    ...(sha ? { commit: short(sha) } : {}),
    ...(note ? { note } : {}),
    ...(url && /^https?:\/\//i.test(url) ? { url } : {}),
    ...(branch ? { branch } : {}),
    ...(message ? { message } : {}),
    ...(job ?? ghName ? { job: job ?? ghName } : {}),
    ...(Number.isFinite(number) ? { order: number } : {}),
    ...(result === "unknown" ? { raw: textOf(said) ?? "" } : {}),
  };
}

const LISTS = ["runs", "workflow_runs", "history", "results", "items"];

/** [job name or null, its rows] for every job the input holds. */
function groupsOf(v: unknown, problems: string[]): [string | null, unknown[]][] {
  if (typeof v === "string") {
    const t = v.trim();
    if (!t) return [];
    if (t.startsWith("[") || t.startsWith("{")) {
      try {
        return groupsOf(JSON.parse(t), problems);
      } catch {
        // JSON Lines: one run per line. A last line still being written is left out.
        const rows: unknown[] = [];
        const all = t.split("\n").filter((l) => l.trim());
        let bad = 0;
        all.forEach((l, k) => {
          try {
            rows.push(JSON.parse(l));
          } catch {
            if (k < all.length - 1) bad++;
          }
        });
        if (bad) problems.push(`${bad} ${bad === 1 ? "line isn't" : "lines aren't"} JSON`);
        return rows.length ? [[null, rows]] : [];
      }
    }
    // "PPFP" or "..F.": one character per run.
    if (/^[pfsx.\-✓✗]{2,}$/i.test(t)) return [[null, [...t]]];
    problems.push("runs isn't JSON, JSON Lines or a list of runs");
    return [];
  }
  if (Array.isArray(v)) {
    const nested = v.length > 0 && v.every((x) => isObj(x) && LISTS.some((k) => Array.isArray(x[k])));
    if (nested) return (v as Obj[]).map((x, k) => [textOf(field(x, "name", "job", "label", "title")) ?? `Job ${k + 1}`, x[LISTS.find((l) => Array.isArray(x[l]))!] as unknown[]]);
    return [[null, v]];
  }
  if (isObj(v)) {
    if (Array.isArray(v.jobs)) return groupsOf(v.jobs, problems);
    const key = LISTS.find((k) => Array.isArray(v[k]));
    if (key) return [[textOf(field(v, "name", "job", "title")) ?? null, v[key] as unknown[]]];
    const maps = Object.entries(v).filter(([, x]) => Array.isArray(x) || (typeof x === "string" && /^[pfsx.\-✓✗]{2,}$/i.test(x)));
    if (maps.length) return maps.map(([name, x]) => [name, typeof x === "string" ? [...x] : (x as unknown[])]);
  }
  if (v != null) problems.push("runs takes a list of {result, at?, duration?, commit?, note?}, gh run list --json output, or {job: runs}");
  return [];
}

export function runHistory(v: unknown, limit = DEFAULT_RUNS): RunsModel {
  const problems: string[] = [];
  const max = Math.max(1, Math.min(MAX_RUNS, Math.round(limit) || DEFAULT_RUNS));
  const jobs = new Map<string, (Run & { order?: number })[]>();
  const unknown = new Set<string>();
  let missing = 0;
  for (const [group, rows] of groupsOf(v, problems))
    rows.forEach((row, k) => {
      const { job, raw, ...run } = readRun(row, k);
      const name = group ?? job ?? "";
      if (raw) unknown.add(raw);
      else if (raw === "") missing++;
      if (!jobs.has(name)) jobs.set(name, []);
      jobs.get(name)!.push(run);
    });
  if (unknown.size) problems.push(`${[...unknown].slice(0, 3).map((u) => `"${u.slice(0, 30)}"`).join(", ")} ${unknown.size === 1 ? "isn't a result" : "aren't results"} (passed, failed, canceled, skipped or running); shown as unknown`);
  if (missing) problems.push(`${missing} ${missing === 1 ? "run has" : "runs have"} no result; shown as unknown`);
  const list = [...jobs].filter(([, r]) => r.length).map(([name, runs]) => history(name, runs, max));
  // Jobs that fail now come first, the longest broken at the top.
  const rank = (j: JobHistory) => (j.state === "failed" ? 0 : j.state === null ? 1 : 2);
  return { jobs: list.sort((a, b) => rank(a) - rank(b) || (a.state === "failed" ? b.streak - a.streak : 0)), problems };
}

function median(ns: number[]): number | null {
  if (!ns.length) return null;
  const s = [...ns].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function history(name: string, given: (Run & { order?: number })[], max: number): JobHistory {
  // Dated runs sort by date, numbered ones by number; anything else keeps the order given, oldest first.
  const key = given.every((r) => r.at !== undefined) ? "at" : given.every((r) => r.order !== undefined) ? "order" : null;
  const all = key ? given.map((r, k) => [r, k] as const).sort(([a, i], [b, j]) => a[key]! - b[key]! || (a.order ?? 0) - (b.order ?? 0) || i - j).map(([r]) => r) : given;
  const settled = all.map((r, k) => [r.result, k] as const).filter(([r]) => r === "passed" || r === "failed") as (readonly ["passed" | "failed", number])[];
  const state = settled.at(-1)?.[0] ?? null;
  let streak = 0;
  while (streak < settled.length && settled[settled.length - 1 - streak][0] === state) streak++;
  // The latest change from passing to failing, on every run known, not only those shown.
  let at = -1;
  for (let k = settled.length - 1; k > 0 && at < 0; k--) if (settled[k][0] === "failed" && settled[k - 1][0] === "passed") at = k;
  const hidden = Math.max(0, all.length - max);
  const runs = all.slice(hidden).map(({ order: _order, ...r }) => r);
  const inView = (k: number | undefined) => (k === undefined || k < hidden ? null : k - hidden);
  const passed = runs.filter((r) => r.result === "passed").length;
  const failed = runs.filter((r) => r.result === "failed").length;
  const timed = runs.filter((r) => r.ms !== undefined);
  const good = timed.filter((r) => r.result === "passed");
  return {
    name,
    runs,
    hidden,
    state,
    streak,
    open: streak > 0 && streak === settled.length,
    passed,
    failed,
    rate: passed + failed ? passed / (passed + failed) : null,
    broke: at < 0 ? null : inView(settled[at][1]),
    fixed: at < 0 || state !== "passed" ? null : inView(settled.slice(at).find(([r]) => r === "passed")?.[1]),
    lastGood: at < 0 ? null : inView(settled[at - 1][1]),
    typicalMs: median((good.length ? good : timed).map((r) => r.ms!)),
  };
}

/** "Failing, 3 in a row", "Passing, all 12 runs", "No finished run". */
export function streakLine(j: JobHistory): string {
  if (!j.state) return "No finished run";
  const word = j.state === "failed" ? "Failing" : "Passing";
  if (j.open) return j.streak === 1 ? `${word}, one run` : `${word}, all ${j.streak} runs`;
  return j.streak === 1 ? `${word} since the last run` : `${word}, ${j.streak} in a row`;
}

/** "82% passed", never 100% with a failure in view. */
export function rateLabel(j: JobHistory): string {
  if (j.rate === null) return "";
  const p = Math.round(j.rate * 100);
  return `${p === 100 && j.failed ? 99 : p === 0 && j.passed ? 1 : p}% passed`;
}

/** Bar heights as a share of the tallest, 0 to 1; null for a run without a time, all null when none has one. */
export function barHeights(runs: Run[]): (number | null)[] {
  const max = Math.max(0, ...runs.map((r) => r.ms ?? 0));
  return runs.map((r) => (r.ms === undefined || !max ? null : r.ms / max));
}
