// WorkGraph: tasks and what they wait on. Reads the shapes task lists come in, works out which
// tasks can start now (never taken from the input when the dependencies say otherwise), names
// unknown ids and cycles, and finds the longest chain of work left.
import { toText } from "./evaluate";

export type WorkState = "done" | "running" | "ready" | "blocked" | "failed";

export interface WorkTask {
  id: string;
  title: string;
  state: WorkState;
  /** How the state reads; "Skipped" for work that was dropped rather than finished. */
  word: string;
  owner?: string;
  note?: string;
  /** Size in the model's unit (minutes for times), when given. */
  size: number | null;
  /** The estimate was a range and size is its upper end. */
  upTo: boolean;
  /** Ids it waits on, in the list. */
  after: string[];
  /** Ids that wait on it. */
  next: string[];
  /** Named dependencies that are not in the list. */
  missing: string[];
  /** What keeps it from starting: unfinished dependencies, then names not in the list. */
  waits: string[];
  /** Whether it is part of a circle of tasks waiting on each other. */
  loop: boolean;
}

export interface WorkModel {
  tasks: WorkTask[];
  byId: Map<string, WorkTask>;
  /** Unfinished tasks of the longest chain left, first to do first. */
  chain: string[];
  /** Its total in the model's unit; null when no task on it has an estimate. */
  chainSize: number | null;
  /** Some of that total is the upper end of a range. */
  chainUpTo: boolean;
  /** Tasks on it without an estimate. */
  chainUnsized: number;
  /** "time" sizes are minutes; any other word is counted as it is. */
  unit: string;
  problems: string[];
}

export const MAX_WORK_TASKS = 2000;
/** A working day, for estimates in days. */
const DAY_MIN = 8 * 60;

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown): string => toText(v).trim();

function pick(o: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) if (o[k] != null && o[k] !== "") return o[k];
  return undefined;
}

const STATES: [RegExp, WorkState, string][] = [
  [/^(skipped|cancell?ed|dropped|wont ?fix|won't fix|not planned)$/, "done", "Skipped"],
  [/^(done|complete|completed|closed|finished|merged|shipped|resolved|success|succeeded|passed|x|true)$/, "done", "Done"],
  [/^(running|in progress|doing|active|started|working|wip|in review|review|current)$/, "running", "Running"],
  [/^(failed|failure|error|errored|broken|crashed)$/, "failed", "Failed"],
  [/^(blocked|waiting|on hold|stuck|paused)$/, "blocked", "Blocked"],
  [/^(ready|todo|to do|open|pending|queued|planned|backlog|new|not started|next|false)$/, "ready", "Ready"],
];

/** A state word in any common spelling; null when it is not one. */
export function readWorkState(v: unknown): { state: WorkState; word: string } | null {
  const s = text(v).toLowerCase().replace(/[_-]+/g, " ").trim();
  if (!s) return null;
  const hit = STATES.find(([re]) => re.test(s));
  return hit ? { state: hit[1], word: hit[2] } : null;
}

const TIME: Record<string, number> = { m: 1, min: 1, mins: 1, minute: 1, minutes: 1, h: 60, hr: 60, hrs: 60, hour: 60, hours: 60, d: DAY_MIN, day: DAY_MIN, days: DAY_MIN, w: DAY_MIN * 5, wk: DAY_MIN * 5, week: DAY_MIN * 5, weeks: DAY_MIN * 5 };

export interface WorkSize {
  size: number;
  unit: string;
  /** Read from a range: the size is its upper end. */
  upTo?: boolean;
}

/**
 * "2h", "1.5 days", "1h 30m", "5 pts" or a number read in `unit`: minutes for times, else the count
 * and its word. A range ("2-3 days") counts as its upper end. Null for anything that isn't one size.
 */
export function readSize(v: unknown, unit: string): WorkSize | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? sized(v, unit) : null;
  const s = text(v)
    .slice(0, 80)
    .toLowerCase()
    .replace(/^(?:~|≈|about|around|approx\.?|circa|ca\.|est\.?)\s*/, "")
    // "5+ days" is at least 5 days.
    .replace(/(\d)\s*\+/g, "$1")
    // 1,000 groups thousands; 1,5 is a decimal comma.
    .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
    .replace(/(\d),(?=\d)/g, "$1.");
  const range = /^(.*\d\s*[a-z]*)\s*(?:-|\u2013|\u2014|\.{2,}|\bto\b)\s*(\d.*)$/.exec(s);
  if (!range) return readTerms(s, unit);
  const high = readTerms(range[2], unit);
  // "2h-3" says its unit once, at the start.
  const low = readTerms(range[1], /[a-z]/.exec(range[2]) ? (/^[\d.\s]+([a-z]+)/.exec(range[2])?.[1] ?? unit) : unit);
  if (!high || !low) return null;
  const top = /[a-z]/.test(range[2]) ? high : readTerms(range[2], /([a-z]+)\s*$/.exec(range[1])?.[1] ?? unit)!;
  return top.unit === low.unit && top.size >= low.size ? { ...top, upTo: true } : null;
}

/** One size: a number and its unit, or several time units after each other ("1h 30m", "1h30"). */
function readTerms(s: string, unit: string): WorkSize | null {
  const terms = [...s.matchAll(/(\d+(?:\.\d+)?)\s*([a-z]*)/g)];
  let end = 0;
  for (const t of terms) {
    if (!/^[\s,]*$/.test(s.slice(end, t.index))) return null;
    end = t.index + t[0].length;
  }
  if (!terms.length) return null;
  if (terms.length === 1) return sized(Number(terms[0][1]), terms[0][2] || unit);
  let total = 0;
  for (let k = 0; k < terms.length; k++) {
    // The bare 30 of "1h30" is minutes.
    const word = terms[k][2] || (/^h/.test(terms[k - 1]?.[2] ?? "") ? "m" : "");
    const r = sized(Number(terms[k][1]), word);
    if (!word || r.unit !== "time") return null;
    total += r.size;
  }
  return { size: total, unit: "time" };
}

function sized(n: number, unit: string): { size: number; unit: string } {
  const u = unit.trim().toLowerCase();
  if (TIME[u]) return { size: n * TIME[u], unit: "time" };
  return { size: n, unit: /^(pt|pts|point|points|sp)$/.test(u) ? "points" : u || "points" };
}

/** A task's estimate in words; "up to 3 d" when it was a range. Null without one. */
export const sizeOf = (t: WorkTask, unit: string): string | null => (t.size == null ? null : `${t.upTo ? "up to " : ""}${formatSize(t.size, unit)}`);

/** A size as people say it: "45 min", "3 h 30 min", "2 d 4 h", "8 points". */
export function formatSize(size: number, unit: string): string {
  if (unit !== "time") {
    const n = Math.round(size * 10) / 10;
    return `${n.toLocaleString("en-US")} ${n === 1 ? unit.replace(/s$/, "") : unit}`;
  }
  const min = Math.round(size);
  if (min < 60) return `${min} min`;
  const d = Math.floor(min / DAY_MIN);
  const h = Math.floor((min - d * DAY_MIN) / 60);
  const m = min % 60;
  if (!d) return m ? `${h} h ${m} min` : `${h} h`;
  return h ? `${d.toLocaleString("en-US")} d ${h} h` : `${d.toLocaleString("en-US")} d`;
}

function idList(v: unknown): string[] {
  const list = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,;]/) : v == null ? [] : [v];
  return list
    .map((x) => {
      const o = rec(x);
      return text(o ? pick(o, ["id", "key", "task", "name", "title"]) : x);
    })
    .filter(Boolean);
}

/** The rows of a list, {tasks: [...]}, {id: task} or JSON text of any of them. */
function rowsOf(v: unknown): unknown[] | null {
  if (typeof v === "string") {
    try {
      return rowsOf(JSON.parse(v));
    } catch {
      return null;
    }
  }
  if (Array.isArray(v)) return v;
  const o = rec(v);
  if (!o) return null;
  for (const k of ["tasks", "items", "nodes", "issues", "steps"]) if (Array.isArray(o[k])) return o[k] as unknown[];
  const entries = Object.entries(o).filter(([, x]) => rec(x) || Array.isArray(x));
  // {build: {after: [...]}} or {build: ["design"]}, as task runners write it.
  return entries.length ? entries.map(([id, x]) => (Array.isArray(x) ? { id, after: x } : { id, ...rec(x) })) : null;
}

export function normalizeWork(input: unknown, unitIn = "h"): WorkModel {
  const model: WorkModel = { tasks: [], byId: new Map(), chain: [], chainSize: null, chainUpTo: false, chainUnsized: 0, unit: "", problems: [] };
  const rows = rowsOf(input);
  if (!rows) {
    model.problems.push("tasks is a list of {id, title, state, after: [ids]}");
    return model;
  }
  const byName = new Map<string, string>();
  const raw: { task: WorkTask; deps: string[]; blocks: string[]; given: WorkState | null; claimed: boolean; sizeUnit: string | null }[] = [];
  let unnamed = 0;
  const seenTwice: string[] = [];
  const oddStates: string[] = [];
  for (const row of rows.slice(0, MAX_WORK_TASKS)) {
    const o = rec(row) ?? (typeof row === "string" ? { id: row } : null);
    const title = o ? text(pick(o, ["title", "name", "label", "subject", "summary", "task"])) : "";
    const id = o ? text(pick(o, ["id", "key", "number"])) || title : "";
    if (!o || !id) {
      unnamed++;
      continue;
    }
    if (model.byId.has(id)) {
      seenTwice.push(id);
      continue;
    }
    const stateIn = pick(o, ["state", "status", "done", "completed"]);
    const given = readWorkState(stateIn);
    if (stateIn !== undefined && !given) oddStates.push(`"${text(stateIn)}"`);
    const sizeIn = pick(o, ["estimate", "size", "points", "hours", "effort", "duration"]);
    const size = readSize(sizeIn, o.points != null && o.estimate == null ? "points" : unitIn);
    const task: WorkTask = {
      id,
      title: title || id,
      state: given?.state ?? "ready",
      word: given?.word ?? "Ready",
      owner: text(pick(o, ["owner", "assignee", "who", "by"])) || undefined,
      note: text(pick(o, ["note", "detail", "reason", "blocker", "description"])) || undefined,
      size: size?.size ?? null,
      upTo: size?.upTo === true,
      after: [],
      next: [],
      missing: [],
      waits: [],
      loop: false,
    };
    if (!size && /\d/.test(text(sizeIn))) model.problems.push(`showing "${task.title}" without an estimate: "${text(sizeIn).slice(0, 40)}" is not one size like 2h, 3 days or 5 points`);
    model.tasks.push(task);
    model.byId.set(id, task);
    raw.push({ task, deps: idList(pick(o, ["after", "dependsOn", "depends_on", "deps", "dependencies", "blockedBy", "blocked_by", "needs", "requires", "waitsOn"])), blocks: idList(pick(o, ["blocks", "unblocks", "before"])), given: given?.state ?? null, claimed: /ready/i.test(text(stateIn)), sizeUnit: size?.unit ?? null });
  }
  for (const t of model.tasks) if (!byName.has(t.title.toLowerCase())) byName.set(t.title.toLowerCase(), t.id);
  const find = (name: string): string | null => (model.byId.has(name) ? name : model.byId.has(name.replace(/^#/, "")) ? name.replace(/^#/, "") : (byName.get(name.toLowerCase()) ?? null));
  const link = (from: WorkTask, to: WorkTask) => {
    if (to.after.includes(from.id)) return;
    to.after.push(from.id);
    from.next.push(to.id);
  };
  const unknown = new Map<string, string[]>();
  for (const { task, deps, blocks } of raw) {
    for (const d of deps) {
      const id = find(d);
      if (id === task.id) {
        task.loop = true;
        model.problems.push(`"${task.title}" waits on itself`);
      } else if (id) link(model.byId.get(id)!, task);
      else {
        task.missing.push(d);
        unknown.set(d, [...(unknown.get(d) ?? []), task.title]);
      }
    }
    for (const b of blocks) {
      const id = find(b);
      if (id && id !== task.id) link(task, model.byId.get(id)!);
      else if (!id) unknown.set(b, [...(unknown.get(b) ?? []), task.title]);
    }
  }
  for (const [name, by] of [...unknown].slice(0, 6)) model.problems.push(`"${by[0]}"${by.length > 1 ? ` and ${by.length - 1} more` : ""} waits on "${name}", which isn't in tasks`);
  if (unnamed) model.problems.push(`${unnamed} ${unnamed === 1 ? "task has" : "tasks have"} no id or title`);
  if (seenTwice.length) model.problems.push(`task id "${seenTwice[0]}" is used twice; the first one counts`);
  if (oddStates.length) model.problems.push(`state ${oddStates[0]} is not done, running, ready, blocked or failed`);

  for (const loop of findLoops(model.tasks)) {
    for (const id of loop) model.byId.get(id)!.loop = true;
    const names = loop.map((id) => model.byId.get(id)!.title);
    const shown = names.length > 6 ? [...names.slice(0, 5), `${names.length - 5} more`] : names;
    model.problems.push(`these wait on each other in a circle, so none can start: ${[...shown, names[0]].join(" → ")}`);
  }

  // What the dependencies say wins over the state given: "ready" with work ahead of it is blocked,
  // and "blocked" with everything ahead of it done is ready, unless a note says what else holds it.
  for (const { task, given, claimed } of raw) {
    task.waits = [...task.after.filter((id) => model.byId.get(id)!.state !== "done").map((id) => model.byId.get(id)!.title), ...task.missing];
    if (task.state !== "ready" && task.state !== "blocked") continue;
    const held = task.waits.length > 0 || task.loop;
    if (claimed && given === "ready" && held && !task.loop) model.problems.push(`showing "${task.title}" as blocked: it is marked ready but waits on ${listWords(task.waits)}`);
    const stays = given === "blocked" && (!!task.note || !task.after.length);
    task.state = held || stays ? "blocked" : "ready";
    task.word = task.state === "ready" ? "Ready" : "Blocked";
  }

  // One unit for the totals: the one most tasks use. Sizes in another unit can't be added to it.
  const units = new Map<string, number>();
  for (const r of raw) if (r.sizeUnit) units.set(r.sizeUnit, (units.get(r.sizeUnit) ?? 0) + 1);
  model.unit = [...units].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  const mixed = raw.filter((r) => r.sizeUnit && r.sizeUnit !== model.unit);
  for (const r of mixed) r.task.size = null;
  if (mixed.length) model.problems.push(`estimates mix ${[...units.keys()].map((u) => (u === "time" ? "time" : u)).join(" and ")}; only ${model.unit === "time" ? "times" : model.unit} are added up`);

  const chain = longestChain(model.tasks, model.byId);
  model.chain = chain;
  const sizes = chain.map((id) => model.byId.get(id)!.size);
  model.chainUpTo = chain.some((id) => model.byId.get(id)!.upTo && model.byId.get(id)!.size != null);
  model.chainUnsized = sizes.filter((s) => s == null).length;
  model.chainSize = sizes.some((s) => s != null) ? sizes.reduce<number>((n, s) => n + (s ?? 0), 0) : null;
  if (rows.length > MAX_WORK_TASKS) model.problems.push(`showing the first ${MAX_WORK_TASKS.toLocaleString("en-US")} of ${rows.length.toLocaleString("en-US")} tasks`);
  return model;
}

export function listWords(names: string[], max = 3): string {
  const shown = names.length > max ? [...names.slice(0, max), `${names.length - max} more`] : names;
  return shown.length < 2 ? (shown[0] ?? "") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

/** Circles of tasks waiting on each other, each in waiting order (Tarjan's components, without recursion). */
function findLoops(tasks: WorkTask[]): string[][] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const on = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  let n = 0;
  for (const start of tasks) {
    if (index.has(start.id)) continue;
    const work: { id: string; k: number }[] = [{ id: start.id, k: 0 }];
    while (work.length) {
      const top = work[work.length - 1];
      if (top.k === 0) {
        index.set(top.id, n);
        low.set(top.id, n++);
        stack.push(top.id);
        on.add(top.id);
      }
      const next = byId.get(top.id)!.next;
      let pushed = false;
      while (top.k < next.length) {
        const to = next[top.k++];
        if (!index.has(to)) {
          work.push({ id: to, k: 0 });
          pushed = true;
          break;
        }
        if (on.has(to)) low.set(top.id, Math.min(low.get(top.id)!, index.get(to)!));
      }
      if (pushed) continue;
      work.pop();
      const up = work[work.length - 1];
      if (up) low.set(up.id, Math.min(low.get(up.id)!, low.get(top.id)!));
      if (low.get(top.id) === index.get(top.id)) {
        const group: string[] = [];
        for (let id = stack.pop()!; ; id = stack.pop()!) {
          on.delete(id);
          group.push(id);
          if (id === top.id) break;
        }
        if (group.length > 1) out.push(walkLoop(group, byId));
      }
    }
  }
  return out;
}

/** One circle inside a component, in order: from its first task along edges that stay inside until it returns. */
function walkLoop(group: string[], byId: Map<string, WorkTask>): string[] {
  const inside = new Set(group);
  const start = group[group.length - 1];
  const from = new Map<string, string>();
  const queue = [start];
  for (let k = 0; k < queue.length; k++) {
    for (const to of byId.get(queue[k])!.next) {
      if (to === start) {
        const path = [queue[k]];
        while (path[0] !== start) path.unshift(from.get(path[0])!);
        return path;
      }
      if (!inside.has(to) || from.has(to)) continue;
      from.set(to, queue[k]);
      queue.push(to);
    }
  }
  return group;
}

/** The unfinished tasks of the heaviest chain left: by total estimate, then by how many tasks. Circles are left out. */
function longestChain(tasks: WorkTask[], byId: Map<string, WorkTask>): string[] {
  const open = (t: WorkTask) => t.state !== "done" && !t.loop;
  const waiting = new Map<string, number>();
  const queue: WorkTask[] = [];
  for (const t of tasks) {
    if (!open(t)) continue;
    const n = t.after.filter((id) => open(byId.get(id)!)).length;
    waiting.set(t.id, n);
    if (!n) queue.push(t);
  }
  const best = new Map<string, { size: number; count: number; from: string | null }>();
  let end: string | null = null;
  const more = (a: { size: number; count: number }, b: { size: number; count: number } | undefined) => !b || a.size > b.size || (a.size === b.size && a.count > b.count);
  for (let k = 0; k < queue.length; k++) {
    const t = queue[k];
    let from: string | null = null;
    for (const id of t.after) if (best.has(id) && more(best.get(id)!, from ? best.get(from) : undefined)) from = id;
    const prev = from ? best.get(from)! : { size: 0, count: 0 };
    best.set(t.id, { size: prev.size + (t.size ?? 0), count: prev.count + 1, from });
    if (more(best.get(t.id)!, end ? best.get(end) : undefined)) end = t.id;
    for (const id of t.next) {
      if (!waiting.has(id)) continue;
      const left = waiting.get(id)! - 1;
      waiting.set(id, left);
      if (!left) queue.push(byId.get(id)!);
    }
  }
  const out: string[] = [];
  for (let id = end; id; id = best.get(id)!.from) out.unshift(id);
  return out;
}

/** A task's whole chain: everything it waits on and everything that waits on it, itself included. */
export function chainOf(byId: Map<string, WorkTask>, id: string): Set<string> {
  const out = new Set<string>([id]);
  for (const way of ["after", "next"] as const) {
    const queue = [id];
    const seen = new Set(queue);
    for (let k = 0; k < queue.length; k++) {
      for (const to of byId.get(queue[k])?.[way] ?? []) {
        if (seen.has(to)) continue;
        seen.add(to);
        out.add(to);
        queue.push(to);
      }
    }
  }
  return out;
}

export function countStates(tasks: WorkTask[]): Record<WorkState, number> {
  const out: Record<WorkState, number> = { done: 0, running: 0, ready: 0, blocked: 0, failed: 0 };
  for (const t of tasks) out[t.state]++;
  return out;
}
