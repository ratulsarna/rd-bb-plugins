// ThreadStatus: one card that answers "is it all done?" for a bb thread. bb's own part (the
// thread's state, the threads it started, what waits on the reader, context and cost) is read live;
// the agent's part (steps, an ETA with its basis, a one-line note) is what iris_status last set,
// with its age, which turns to a warning while the thread is still working and the part is old.
// Pure logic here; the view is chunks/thread-status.tsx and the tool is iris_status.

// It is imported by core/pins.ts, so it stays in the main bundle: no imports, nothing heavy.

export type StepState = "done" | "current" | "next" | "failed" | "skipped";
export const STEP_STATES: readonly StepState[] = ["done", "current", "next", "failed", "skipped"];

export interface StatusStep {
  label: string;
  state: StepState;
}

/** What the agent sets with iris_status: kept on the status pin, written into its card. */
export interface StatusPart {
  steps: StatusStep[];
  eta?: string;
  /** What the ETA rests on ("2 of 5 steps took 25 min"). */
  basis?: string;
  note?: string;
  /** When the agent last set it, ms since the epoch. */
  at: number;
}

export const MAX_STEPS = 20;
export const MAX_STEP_LABEL = 120;
export const MAX_NOTE = 280;
export const MAX_ETA = 60;
export const MAX_BASIS = 160;
/** Minutes after which the agent's part counts as old while the thread still works. */
export const STALE_AFTER_MIN = 10;
/** The status pin's id and title in every thread. */
export const STATUS_PIN_ID = "thread-status";
export const STATUS_PIN_TITLE = "Status";

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const text = (v: unknown, n: number): string | undefined => (typeof v === "string" && v.trim() ? clip(v.trim().replace(/\s+/g, " "), n) : undefined);

/** Since when, in words: "just now", "4 min ago", "2 h ago", "3 d ago". Empty for no time. */
export function ageText(at: number | null | undefined, now: number): string {
  if (!at || !Number.isFinite(at)) return "";
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86_400)} d ago`;
}

/** A time from ms, seconds, an ISO string or a Date-like number; null when it can't be read. */
export function readTime(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return v < 1e11 ? v * 1000 : v;
  if (typeof v === "string" && v.trim()) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) return n < 1e11 ? n * 1000 : n;
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

/** One step from a string or {label, state}; null when it has no label. */
function readStep(v: unknown): StatusStep | null {
  if (typeof v === "string") return v.trim() ? { label: clip(v.trim(), MAX_STEP_LABEL), state: "next" } : null;
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const label = text(o.label ?? o.title ?? o.name, MAX_STEP_LABEL);
  if (!label) return null;
  const raw = typeof o.state === "string" ? o.state : typeof o.status === "string" ? o.status : "";
  const state = STEP_STATES.includes(raw as StepState) ? (raw as StepState) : raw === "active" || raw === "doing" || raw === "running" ? "current" : raw === "todo" || raw === "pending" ? "next" : raw === "error" || raw === "blocked" ? "failed" : o.done === true ? "done" : "next";
  return { label, state };
}

/** Steps as given: strings or {label, state}, up to MAX_STEPS. */
export function readSteps(v: unknown): StatusStep[] {
  if (!Array.isArray(v)) return [];
  const out: StatusStep[] = [];
  for (const item of v) {
    const s = readStep(item);
    if (s) out.push(s);
    if (out.length >= MAX_STEPS) break;
  }
  return out;
}

/**
 * Marks the step at `at` (0-based) current: those before it done, those after it next. A step the
 * agent marked failed or skipped keeps that mark.
 */
export function markCurrent(steps: StatusStep[], at: number): StatusStep[] {
  return steps.map((s, k) => (s.state === "failed" || s.state === "skipped" ? s : { label: s.label, state: k < at ? "done" : k === at ? "current" : "next" }));
}

/** Where `current` points: a 1-based number or a step's label (case-insensitive); -1 when neither. */
export function stepIndex(steps: StatusStep[], current: unknown): number {
  if (typeof current === "number" && Number.isInteger(current)) return current >= 1 && current <= steps.length ? current - 1 : -1;
  if (typeof current === "string" && current.trim()) {
    const want = current.trim().toLowerCase();
    const k = steps.findIndex((s) => s.label.toLowerCase() === want);
    if (k >= 0) return k;
    const n = Number(want);
    if (Number.isInteger(n) && n >= 1 && n <= steps.length) return n - 1;
  }
  return -1;
}

export interface StatusInput {
  steps?: unknown;
  current?: unknown;
  done?: boolean;
  eta?: string;
  basis?: string;
  note?: string;
}

/**
 * The agent's part after an iris_status call. Fields left out keep what was set before; an empty
 * string clears eta, basis or note. New plain steps keep the step that was current (by label) when
 * it is still in the list, else the first step is current. done marks every step done.
 */
export function mergeStatus(prev: StatusPart | undefined, input: StatusInput, now: number): { ok: true; part: StatusPart } | { ok: false; error: string } {
  let steps = input.steps !== undefined ? readSteps(input.steps) : (prev?.steps ?? []);
  if (input.steps !== undefined && !Array.isArray(input.steps)) return { ok: false, error: "steps must be a list of step names or {label, state}" };
  if (input.current !== undefined && input.current !== null) {
    const at = stepIndex(steps, input.current);
    if (at < 0) return { ok: false, error: steps.length ? `current must be a step number from 1 to ${steps.length} or one of the step names: ${steps.map((s) => `"${s.label}"`).join(", ")}` : "current needs steps: pass steps too" };
    steps = markCurrent(steps, at);
  } else if (input.steps !== undefined && !steps.some((s) => s.state !== "next")) {
    // Plain names with no current: the step that was current stays current, else the first one.
    const was = prev?.steps.find((s) => s.state === "current")?.label.toLowerCase();
    const k = was ? steps.findIndex((s) => s.label.toLowerCase() === was) : -1;
    if (steps.length) steps = markCurrent(steps, Math.max(0, k));
  }
  if (input.done) steps = steps.map((s) => (s.state === "failed" || s.state === "skipped" ? s : { label: s.label, state: "done" }));
  const keep = (given: string | undefined, before: string | undefined, n: number) => (given === undefined ? before : given.trim() ? clip(given.trim().replace(/\s+/g, " "), n) : undefined);
  const eta = input.done ? undefined : keep(input.eta, prev?.eta, MAX_ETA);
  const basis = input.done || eta === undefined ? undefined : keep(input.basis, input.eta !== undefined && input.basis === undefined ? undefined : prev?.basis, MAX_BASIS);
  const note = keep(input.note, prev?.note, MAX_NOTE);
  if (!steps.length && !eta && !note) return { ok: false, error: input.done ? "done marks the steps done, and this card has none: give a note saying what finished" : "give at least steps, an eta or a note" };
  return { ok: true, part: { steps, ...(eta ? { eta } : {}), ...(basis ? { basis } : {}), ...(note ? { note } : {}), at: now } };
}

/** A stored agent part, cleaned; undefined when it isn't one. */
export function normalizeStatusPart(v: unknown): StatusPart | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const at = typeof o.at === "number" && Number.isFinite(o.at) ? o.at : 0;
  const steps = readSteps(o.steps);
  const eta = text(o.eta, MAX_ETA);
  const basis = text(o.basis, MAX_BASIS);
  const note = text(o.note, MAX_NOTE);
  if (!steps.length && !eta && !note) return undefined;
  return { steps, ...(eta ? { eta } : {}), ...(basis && eta ? { basis } : {}), ...(note ? { note } : {}), at };
}

/**
 * The status card's Iris source for an agent part. Values go in as JSON, which Iris reads as the
 * same literals, so no label or note can break out of its prop. compact draws the one-line form.
 */
export function statusSource(part: StatusPart, opts: { compact?: boolean } = {}): string {
  const props = [
    part.steps.length ? `steps={${JSON.stringify(part.steps)}}` : "",
    part.eta ? `eta={${JSON.stringify(part.basis ? { text: part.eta, basis: part.basis } : part.eta)}}` : "",
    part.note ? `note={${JSON.stringify(part.note)}}` : "",
    `updated={${Math.round(part.at)}}`,
    opts.compact ? "compact" : "",
  ].filter(Boolean);
  return `<ThreadStatus ${props.join(" ")} />`;
}

/** What the agent is told after iris_status: what the card shows and when to call again. */
export function statusReply(replaced: boolean, part: StatusPart, count: number, maxPins: number): string {
  const cur = part.steps.findIndex((s) => s.state === "current");
  const done = part.steps.filter((s) => s.state === "done").length;
  const where = cur >= 0 ? `step ${cur + 1} of ${part.steps.length} (${part.steps[cur].label})` : part.steps.length ? `${done} of ${part.steps.length} steps done` : "no steps";
  return `${replaced ? "Updated" : "Pinned"} the status card (id ${STATUS_PIN_ID}, ${count} of ${maxPins} pins): ${where}${part.eta ? `, ETA ${part.eta}` : ""}${part.note ? `, note "${part.note}"` : ""}. The person sees it beside the conversation with its age. bb's part (this thread's state, its subthreads, what waits on the person, context and cost) refreshes by itself. Call iris_status again at each checkpoint, and with done: true at the end; the card warns when your part is over ${STALE_AFTER_MIN} minutes old while the thread works. Fields you leave out keep their value.`;
}

// ---------- the live model ----------

export type ThreadState = "working" | "waiting" | "failed" | "done" | "idle";

export const STATE_LABEL: Record<ThreadState, string> = { working: "Working", waiting: "Waiting on you", failed: "Failed", done: "Done", idle: "Idle" };

export interface SubthreadRow {
  id: string | null;
  title: string;
  state: ThreadState;
  updatedAt: number | null;
  queued: boolean;
}

export type WaitKind = "question" | "approval" | "plan" | "input";

export interface WaitingItem {
  threadId: string | null;
  /** Null for this thread itself. */
  threadTitle: string | null;
  kind: WaitKind;
  /** The question or what needs approving; null when bb doesn't say. */
  title: string | null;
  since: number | null;
}

export interface StatusModel {
  state: ThreadState;
  /** The thread's own state from bb, before steps and subthreads are taken into account. */
  threadState: ThreadState | null;
  title: string | null;
  subthreads: SubthreadRow[];
  rollup: { working: number; waiting: number; failed: number; idle: number; total: number };
  waiting: WaitingItem[];
  context: { used: number; window: number | null; percent: number | null } | null;
  cost: { amount: number; currency: string } | null;
  steps: StatusStep[];
  done: number;
  currentIndex: number;
  eta: string | null;
  basis: string | null;
  note: string | null;
  updated: number | null;
  age: string;
  /** The agent's part is old while the thread is still working: it may mislead. */
  stale: boolean;
  /** What couldn't be read, in words. */
  problems: string[];
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** A bb thread's state: waiting on the reader first, then failed, working, idle. */
export function threadState(t: { status?: unknown; waitingOnYou?: unknown }): ThreadState {
  if (t.waitingOnYou === true) return "waiting";
  const s = typeof t.status === "string" ? t.status : "";
  if (s === "error" || s === "failed") return "failed";
  if (RUNNING.has(s)) return "working";
  return "idle";
}

/** bb statuses that mean the thread is doing something now (as core/project.ts RUNNING). */
const RUNNING = new Set(["waiting-for-host", "active", "pending", "provisioning", "starting", "stopping", "running", "working"]);

const ORDER: Record<ThreadState, number> = { waiting: 0, failed: 1, working: 2, idle: 3, done: 3 };

/** Subthreads, the ones waiting on the reader first, then failed, working and idle; newest first within each. */
export function readSubthreads(v: unknown): SubthreadRow[] {
  if (!Array.isArray(v)) return [];
  return v
    .map(rec)
    .filter((r) => str(r.title) !== null || str(r.id) !== null)
    .map((r) => ({ id: str(r.id), title: str(r.title) ?? str(r.id) ?? "Untitled thread", state: threadState(r), updatedAt: readTime(r.updatedAt), queued: r.queuedWork === "waiting" || r.queuedWork === "failed" }))
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

const WAIT_KINDS: readonly WaitKind[] = ["question", "approval", "plan", "input"];

/** What bb:waiting returns, cleaned: this thread's own items first, then the oldest first. */
export function readWaiting(v: unknown): WaitingItem[] {
  if (!Array.isArray(v)) return [];
  return v
    .map(rec)
    .map((r) => ({
      threadId: str(r.threadId),
      threadTitle: r.own === true ? null : str(r.threadTitle),
      kind: WAIT_KINDS.includes(r.kind as WaitKind) ? (r.kind as WaitKind) : "input",
      title: str(r.title),
      since: readTime(r.since),
      own: r.own === true,
    }))
    // Oldest first; an item without a time goes after the dated ones.
    .sort((a, b) => Number(b.own) - Number(a.own) || (a.since ?? Infinity) - (b.since ?? Infinity))
    .map(({ own: _own, ...item }) => item);
}

export interface StatusProps {
  thread?: unknown;
  threads?: unknown;
  waiting?: unknown;
  steps?: unknown;
  /** "about 20 min", minutes, or {text, basis}. */
  eta?: unknown;
  note?: unknown;
  updated?: unknown;
  /** Minutes before the agent's part warns; default STALE_AFTER_MIN. */
  staleAfter?: unknown;
}

/** An ETA prop: its text and what it rests on. */
export function readEta(v: unknown): { text: string | null; basis: string | null } {
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return { text: `${Math.round(v)} min`, basis: null };
  if (typeof v === "string") return { text: text(v, MAX_ETA) ?? null, basis: null };
  const o = rec(v);
  const t = text(o.text ?? o.value ?? o.eta, MAX_ETA) ?? (typeof o.minutes === "number" && Number.isFinite(o.minutes) ? `${Math.round(o.minutes)} min` : null);
  return t ? { text: t, basis: text(o.basis, MAX_BASIS) ?? null } : { text: null, basis: null };
}

/** Errors from a load, passed in by the view so the card can say what it couldn't read. */
export interface LoadErrors {
  thread?: string;
  threads?: string;
  waiting?: string;
}

export function readStatus(p: StatusProps, now: number, errors: LoadErrors = {}): StatusModel {
  const problems: string[] = [];
  const t = p.thread === undefined || p.thread === null ? null : rec(p.thread);
  if (errors.thread) problems.push(`this thread's state: ${errors.thread}`);
  const subthreads = readSubthreads(p.threads);
  if (errors.threads) problems.push(`subthreads: ${errors.threads}`);
  const steps = readSteps(p.steps);
  const eta = readEta(p.eta);
  const own = t ? threadState(t) : null;
  // Waiting items: bb's own list when it was read, else one line per thread bb marks as waiting.
  let waiting: WaitingItem[];
  if (Array.isArray(p.waiting)) waiting = readWaiting(p.waiting);
  else {
    waiting = [];
    if (own === "waiting") waiting.push({ threadId: str(t?.id), threadTitle: null, kind: "input", title: null, since: null });
    for (const s of subthreads) if (s.state === "waiting") waiting.push({ threadId: s.id, threadTitle: s.title, kind: "input", title: null, since: null });
  }
  const rollup = { working: 0, waiting: 0, failed: 0, idle: 0, total: subthreads.length };
  for (const s of subthreads) rollup[s.state === "done" ? "idle" : s.state]++;
  const allDone = steps.length > 0 && steps.every((s) => s.state === "done" || s.state === "skipped");
  const anyFailed = steps.some((s) => s.state === "failed");
  // The headline is the thread's own state while it waits, fails or works. A thread at rest reads
  // as what its work comes to: something waiting on the reader, subthreads still working, a failed
  // step or subthread, every step done, else idle.
  const state: ThreadState =
    own === "waiting" || own === "failed" || own === "working"
      ? own
      : waiting.length > 0
        ? "waiting"
        : rollup.working > 0
          ? "working"
          : anyFailed || rollup.failed > 0
            ? "failed"
            : allDone
              ? "done"
              : "idle";
  const ctx = rec(t?.context);
  const used = num(ctx.used);
  const window = num(ctx.window);
  const cost = rec(t?.cost);
  const updated = readTime(p.updated);
  const staleMin = Math.max(1, num(p.staleAfter) ?? STALE_AFTER_MIN);
  const hasPart = steps.length > 0 || eta.text !== null || str(p.note) !== null;
  return {
    state,
    threadState: own,
    title: str(t?.title),
    subthreads,
    rollup,
    waiting,
    context: used !== null ? { used, window: window || null, percent: num(ctx.percent) ?? (window ? Math.round((used / window) * 1000) / 10 : null) } : null,
    cost: num(cost.amount) !== null ? { amount: num(cost.amount) as number, currency: str(cost.currency) ?? "USD" } : null,
    steps,
    done: steps.filter((s) => s.state === "done").length,
    currentIndex: steps.findIndex((s) => s.state === "current"),
    eta: eta.text,
    basis: eta.basis,
    note: str(p.note),
    updated,
    age: ageText(updated, now),
    // A finished list isn't out of date, however long the thread works on after it.
    stale: hasPart && updated !== null && own === "working" && !allDone && now - updated > staleMin * 60_000,
    problems,
  };
}

/** The one-line form after the state: the step, the ETA, what waits and what works, for the header row. */
export function statusLine(m: StatusModel): string {
  const step = m.currentIndex >= 0 ? `Step ${m.currentIndex + 1} of ${m.steps.length}: ${m.steps[m.currentIndex].label}` : m.steps.length ? `${m.done} of ${m.steps.length} steps done` : null;
  const working = m.rollup.working ? `${m.rollup.working} ${m.rollup.working === 1 ? "subthread" : "subthreads"} working` : null;
  return [step, m.eta && m.state !== "done" ? `ETA ${m.eta}` : null, m.waiting.length ? `${m.waiting.length} waiting on you` : null, working].filter(Boolean).join(", ");
}

/** The subthread roll-up in words: "3 working, 1 waiting on you, 1 failed, 2 idle". */
export function rollupText(r: StatusModel["rollup"]): string {
  return [r.working ? `${r.working} working` : "", r.waiting ? `${r.waiting} waiting on you` : "", r.failed ? `${r.failed} failed` : "", r.idle ? `${r.idle} idle` : ""].filter(Boolean).join(", ");
}

// ---------- bb's pending interactions, for bb:waiting ----------

const MAX_WAIT_TITLE = 160;

/**
 * One of bb's pending interactions as a waiting item: its kind and a title a person reads
 * ("Which layout should the card use?", "Run npm publish"). Null when it no longer waits.
 */
export function waitingItemOf(interaction: unknown): { kind: WaitKind; title: string | null; since: number | null } | null {
  const i = rec(interaction);
  if (i.status !== undefined && i.status !== "pending") return null;
  const payload = rec(i.payload);
  const since = num(i.createdAt);
  const cut = (s: string | null) => (s ? clip(s.replace(/\s+/g, " "), MAX_WAIT_TITLE) : null);
  if (payload.kind === "user_question") {
    const qs = Array.isArray(payload.questions) ? payload.questions.map(rec) : [];
    const first = str(qs[0]?.prompt) ?? str(qs[0]?.shortLabel);
    return { kind: "question", title: first ? cut(qs.length > 1 ? `${first} (and ${qs.length - 1} more)` : first) : null, since };
  }
  if (payload.kind === "approval") {
    const s = rec(payload.subject);
    if (s.kind === "plan") return { kind: "plan", title: "Approve the plan", since };
    const title =
      s.kind === "command" && str(s.command)
        ? `Run ${str(s.command)}`
        : s.kind === "file_change"
          ? str(s.writeScope)
            ? `Change files in ${str(s.writeScope)}`
            : "Change files"
          : s.kind === "permission_grant"
            ? str(s.toolName)
              ? `Grant permissions to ${str(s.toolName)}`
              : "Grant permissions"
            : s.kind === "tool_use"
              ? (str(rec(s.presentation).title) ?? (str(s.tool) ? `Use ${str(s.tool)}` : null))
              : null;
    return { kind: "approval", title: cut(title ?? str(payload.reason)), since };
  }
  return { kind: "input", title: cut(str(payload.title)), since };
}
