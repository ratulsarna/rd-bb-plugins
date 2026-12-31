// ThreadStatus (chunk "status"): a thread at a glance. bb's part loads live through the card's
// runtime (bb:thread, bb:threads, bb:waiting, re-read every 2 s on screen, so it needs no agent
// turn); the agent's part comes from props iris_status writes. Logic lives in core/thread-status.ts.
// In bb's gallery, where no thread exists, bb's part draws a small sample, marked as such.

import { useState, type ReactNode } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Chip, Glyph, Shimmer, cn, useEnv, useNow } from "@iris/ui";
import { isPendingValue } from "../core/evaluate";
import { type LoadErrors, STATE_LABEL, type StatusModel, type StatusStep, type SubthreadRow, type ThreadState, type WaitingItem, ageText, readStatus, rollupText, statusLine } from "../core/thread-status";
import type { ViewProps } from "../ui/render";

type Palette = ReturnType<typeof useEnv>["palette"];
type Env = ReturnType<typeof useEnv>;

/** A bb source: what the card passes, else load(spec), live. `passed` with nothing given reads nothing. */
function bbValue(env: Env, given: unknown, spec: string, passed = false): { value: unknown; loading: boolean; error?: string } {
  if (given !== undefined || passed) return isPendingValue(given) ? { value: undefined, loading: true } : { value: given, loading: false };
  try {
    const v = env.runtime.loadLive(spec);
    return isPendingValue(v) ? { value: undefined, loading: true } : { value: v, loading: false };
  } catch (e) {
    return { value: undefined, loading: false, error: (e instanceof Error ? e.message : String(e)).replace(/^load\("[^"]*"\): /, "") };
  }
}

const now0 = Date.now();
/** bb's part in the gallery, where there is no thread to read. */
const SAMPLE = {
  thread: { status: "active", waitingOnYou: false, context: { used: 412_000, window: 1_000_000, percent: 41.2 }, cost: { amount: 4.82, currency: "USD" } },
  threads: [
    { id: null, title: "Review: onboarding copy", status: "idle", waitingOnYou: true, updatedAt: now0 - 240_000 },
    { id: null, title: "Onboarding: permissions step", status: "active", waitingOnYou: false, updatedAt: now0 - 15_000 },
  ],
  waiting: [{ threadId: null, threadTitle: "Review: onboarding copy", own: false, kind: "question", title: "Keep the short welcome line or the long one?", since: now0 - 240_000 }],
};

const toneOf = (p: Palette, s: ThreadState) => (s === "working" ? p.tone.info : s === "waiting" ? p.tone.warn : s === "failed" ? p.tone.bad : s === "done" ? p.tone.good : p.tone.neutral);

function Dot({ state, size = "size-2" }: { state: ThreadState; size?: string }) {
  const { palette } = useEnv();
  return <span aria-hidden className={cn("inline-block shrink-0 rounded-full", size, state === "working" && "iris-pulse")} style={{ background: toneOf(palette, state) }} />;
}

export function ThreadStatusView({ props }: ViewProps) {
  const env = useEnv();
  const now = useNow(30_000);
  // bb's part: what the card passes in bb={{thread, threads, waiting}}, else this thread, live.
  const given = props.bb && typeof props.bb === "object" && !isPendingValue(props.bb) ? (props.bb as Record<string, unknown>) : null;
  const pending = isPendingValue(props.bb);
  const thread = pending ? { value: undefined, loading: true } : bbValue(env, given ? (given.thread ?? null) : undefined, "bb:thread");
  const threads = pending ? { value: undefined, loading: true } : bbValue(env, given ? (given.threads ?? []) : undefined, "bb:threads");
  const waiting = pending ? { value: undefined, loading: true } : bbValue(env, given ? given.waiting : undefined, "bb:waiting", given !== null);
  // No thread (bb's gallery): bb's part can't be read, so a sample stands in.
  const sample = !env.threadId && [thread, threads, waiting].some((r) => r.error);
  if (!sample && thread.loading) return <Shimmer className={props.compact === true ? "h-5" : "h-28"} />;
  const errors: LoadErrors = sample ? {} : { thread: thread.error, threads: threads.error, waiting: undefined };
  const m = readStatus(
    {
      thread: sample ? SAMPLE.thread : thread.value,
      threads: sample ? SAMPLE.threads : threads.value,
      // A failed bb:waiting falls back to bb's waiting flags; it isn't worth a problem line.
      waiting: sample ? SAMPLE.waiting : waiting.value,
      steps: props.steps,
      eta: props.eta,
      note: props.note,
      updated: props.updated,
    },
    now,
    errors,
  );
  if (props.compact === true) return <Compact m={m} />;
  return <Full m={m} sample={sample} now={now} />;
}

// ---------- one line, for the thread header row ----------

function Compact({ m }: { m: StatusModel }) {
  const { palette } = useEnv();
  const line = statusLine(m);
  return (
    <div className="flex min-w-0 items-center gap-2 text-[12.5px]" role="status">
      <Dot state={m.state} />
      <span className="shrink-0 font-medium">{STATE_LABEL[m.state]}</span>
      {line ? <span className="min-w-0 flex-1 truncate text-muted-foreground">{line}</span> : <span className="flex-1" />}
      {m.age ? (
        <span className="inline-flex shrink-0 items-center gap-1 tabular-nums text-muted-foreground" style={m.stale ? { color: palette.tone.warn } : undefined} title={m.stale ? "The agent's part is old while the thread is still working" : undefined}>
          {m.stale ? <Glyph name="clock-alert" size={12} /> : null}
          {m.age}
        </span>
      ) : null}
    </div>
  );
}

// ---------- the card ----------

function Full({ m, sample, now }: { m: StatusModel; sample: boolean; now: number }) {
  const hasPart = m.steps.length > 0 || m.eta !== null || m.note !== null;
  const costText = m.cost ? money(m.cost.amount, m.cost.currency) : null;
  const ctxText = m.context ? (m.context.percent !== null ? `${fmtPct(m.context.percent)} of context` : `${compact(m.context.used)} tokens`) : null;
  return (
    <div className="flex min-w-0 flex-col gap-3.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex min-w-0 items-center gap-2">
          <Dot state={m.state} size="size-2.5" />
          <span className="text-[15px] font-semibold leading-snug tracking-[-0.01em]">{STATE_LABEL[m.state]}</span>
        </span>
        {ctxText || costText || sample ? (
          <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs tabular-nums text-muted-foreground">
            {sample ? <span>Sample data</span> : null}
            {ctxText ? <span title={m.context?.window ? `${compact(m.context.used)} of ${compact(m.context.window)} tokens` : undefined}>{ctxText}</span> : null}
            {ctxText && costText ? <span aria-hidden>·</span> : null}
            {costText ? <span>{costText}</span> : null}
          </span>
        ) : null}
      </div>

      {m.waiting.length ? <WaitingList items={m.waiting} now={now} sample={sample} titled={m.state !== "waiting"} /> : null}
      {hasPart ? <AgentPart m={m} /> : null}
      {m.subthreads.length ? <Subthreads m={m} now={now} sample={sample} /> : null}
      {m.problems.length ? (
        <ul className="text-xs text-muted-foreground">
          {m.problems.map((p) => (
            <li key={p}>Couldn't read {p}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function AgentPart({ m }: { m: StatusModel }) {
  const { palette } = useEnv();
  const warn = palette.tone.warn;
  const cur = m.currentIndex;
  const heading = cur >= 0 ? `Step ${cur + 1} of ${m.steps.length}` : m.steps.length ? (m.done === m.steps.length ? `All ${m.steps.length} steps done` : `${m.done} of ${m.steps.length} steps done`) : "From the agent";
  return (
    <section className="min-w-0" aria-label="The agent's progress">
      {m.stale ? (
        <div role="status" className="mb-2 flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-xs" style={{ background: `color-mix(in oklab, ${warn} 14%, transparent)` }}>
          <Glyph name="clock-alert" size={13} color={warn} className="shrink-0" />
          <span className="min-w-0 text-foreground">Updated {m.age} while this thread is still working, so it may be out of date.</span>
        </div>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="text-[13px] font-medium">{heading}</span>
        {m.age && !m.stale ? <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">Updated {m.age}</span> : null}
      </div>
      {m.steps.length ? <StepBar steps={m.steps} /> : null}
      {m.steps.length ? <StepList steps={m.steps} /> : null}
      {m.eta && m.state !== "done" ? (
        <p className="mt-2 text-[13px]">
          <span className="text-muted-foreground">ETA </span>
          {m.eta}
          {m.basis ? <span className="text-muted-foreground"> ({lowerFirst(m.basis)})</span> : null}
        </p>
      ) : null}
      {m.note ? <p className="mt-1.5 break-words text-[13px] text-muted-foreground">{m.note}</p> : null}
    </section>
  );
}

function StepBar({ steps }: { steps: StatusStep[] }) {
  const { palette } = useEnv();
  const color = (s: StatusStep) => (s.state === "done" ? palette.tone.good : s.state === "current" ? palette.tone.info : s.state === "failed" ? palette.tone.bad : "var(--muted)");
  return (
    <div className="mt-2 flex h-1.5 w-full gap-1" role="img" aria-label={steps.map((s) => `${s.label}: ${s.state}`).join(", ")}>
      {steps.map((s, k) => (
        <span key={k} className="h-full min-w-1.5 flex-1 rounded-full" style={{ background: color(s) }} />
      ))}
    </div>
  );
}

/** Steps; past seven, the finished ones fold into one line that opens them. */
function StepList({ steps }: { steps: StatusStep[] }) {
  const { palette } = useEnv();
  const [open, setOpen] = useState(false);
  const doneCount = steps.filter((s) => s.state === "done").length;
  const fold = steps.length > 7 && doneCount > 1 && !open;
  const shown = fold ? steps.filter((s) => s.state !== "done") : steps;
  const mark = (s: StatusStep): ReactNode =>
    s.state === "done" ? (
      <Glyph name="check" size={14} color={palette.tone.good} />
    ) : s.state === "current" ? (
      <span className="size-2 rounded-full" style={{ background: palette.tone.info }} />
    ) : s.state === "failed" ? (
      <Glyph name="x" size={14} color={palette.tone.bad} />
    ) : s.state === "skipped" ? (
      <Glyph name="minus" size={14} className="text-muted-foreground" />
    ) : (
      <span className="size-2 rounded-full" style={{ boxShadow: "inset 0 0 0 1.5px color-mix(in oklab, var(--foreground) 40%, transparent)" }} />
    );
  // Every mark sits in the same box, so the labels line up whatever the state.
  const icon = (s: StatusStep): ReactNode => (
    <span className="grid size-4 place-items-center" aria-hidden>
      {mark(s)}
    </span>
  );
  return (
    <ol className="mt-2.5 flex flex-col gap-1 text-[13px]">
      {fold ? (
        <li>
          <button type="button" onClick={() => setOpen(true)} className="iris-hit -mx-1 flex items-center gap-2 rounded-md px-1 text-muted-foreground hover:bg-state-hover hover:text-foreground">
            {icon({ label: "", state: "done" })}
            {doneCount} done
            <Glyph name="chevron-down" size={12} />
          </button>
        </li>
      ) : null}
      {shown.map((s) => (
        <li key={`${s.label}-${steps.indexOf(s)}`} className="flex min-w-0 items-start gap-2">
          <span className="mt-0.5 shrink-0">{icon(s)}</span>
          <span className={cn("min-w-0 break-words", s.state === "current" ? "font-medium text-foreground" : s.state === "next" ? "text-foreground" : "text-muted-foreground")}>
            {s.label}
            {s.state === "failed" ? <span className="text-muted-foreground"> (failed)</span> : s.state === "skipped" ? <span> (skipped)</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

const WAIT_ICON: Record<WaitingItem["kind"], string> = { question: "circle-question-mark", approval: "shield-check", plan: "list-checks", input: "message-square" };
const WAIT_FALLBACK: Record<WaitingItem["kind"], string> = { question: "A question for you", approval: "An approval", plan: "A plan to approve", input: "Waiting for your answer" };

/** What waits on the reader; under a "Waiting on you" headline it needs no heading of its own. */
function WaitingList({ items, now, sample, titled }: { items: WaitingItem[]; now: number; sample: boolean; titled: boolean }) {
  const { palette, threadId } = useEnv();
  const navigate = useBbNavigate();
  return (
    <section className="min-w-0" aria-label="Waiting on you">
      {titled ? <SectionHead title="Waiting on you" detail={items.length > 1 ? String(items.length) : undefined} /> : null}
      <ul className={cn("overflow-hidden rounded-[10px] ring-1 ring-border [&>li+li]:border-t [&>li+li]:border-border", titled && "mt-1.5")}>
        {items.map((w, k) => {
          const where = w.threadTitle ?? "This thread";
          const go = !sample && w.threadId && w.threadId !== threadId ? () => navigate.toThread(w.threadId as string) : null;
          const body = (
            <>
              <Glyph name={WAIT_ICON[w.kind]} size={14} color={palette.tone.warn} className="mt-0.5 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className={cn("block break-words text-[13px]", !w.title && "text-muted-foreground")}>{w.title ?? WAIT_FALLBACK[w.kind]}</span>
                <span className="flex min-w-0 text-[11.5px] text-muted-foreground">
                  <span className="min-w-0 truncate">{where}</span>
                  {w.since ? <span className="shrink-0 whitespace-pre tabular-nums">{` · ${ageText(w.since, now)}`}</span> : null}
                </span>
              </span>
            </>
          );
          return (
            <li key={k}>
              {go ? (
                <button type="button" onClick={go} className="flex w-full min-w-0 items-start gap-2.5 px-2.5 py-2 text-left hover:bg-muted/40" title="Open the thread">
                  {body}
                </button>
              ) : (
                <div className="flex min-w-0 items-start gap-2.5 px-2.5 py-2">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const FIRST_ROWS = 6;

function Subthreads({ m, now, sample }: { m: StatusModel; now: number; sample: boolean }) {
  const navigate = useBbNavigate();
  const [all, setAll] = useState(false);
  const rows = all ? m.subthreads : m.subthreads.slice(0, FIRST_ROWS);
  return (
    <section className="min-w-0" aria-label="Subthreads">
      <SectionHead title={m.subthreads.length === 1 ? "1 subthread" : `${m.subthreads.length} subthreads`} detail={rollupText(m.rollup)} />
      <ul className="mt-1.5 overflow-hidden rounded-[10px] ring-1 ring-border [&>li+li]:border-t [&>li+li]:border-border">
        {rows.map((t, k) => (
          <li key={t.id ?? k}>
            <SubthreadLine t={t} now={now} go={!sample && t.id ? () => navigate.toThread(t.id as string) : null} />
          </li>
        ))}
      </ul>
      {m.subthreads.length > FIRST_ROWS ? (
        <button type="button" onClick={() => setAll((v) => !v)} className="iris-hit mt-1 rounded-md px-1 text-xs text-muted-foreground hover:bg-state-hover hover:text-foreground">
          {all ? "Show fewer" : `Show all ${m.subthreads.length}`}
        </button>
      ) : null}
    </section>
  );
}

function SubthreadLine({ t, now, go }: { t: SubthreadRow; now: number; go: (() => void) | null }) {
  const inner = (
    <>
      <Dot state={t.state} />
      <span className="min-w-0 flex-1 truncate text-[13px]">{t.title}</span>
      {t.state !== "idle" ? (
        <Chip tone={t.state === "working" ? "info" : t.state === "waiting" ? "warn" : t.state === "failed" ? "bad" : "good"} className="shrink-0">
          {STATE_LABEL[t.state]}
        </Chip>
      ) : null}
      {t.updatedAt ? <span className="w-[4.5rem] shrink-0 whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground">{ageText(t.updatedAt, now)}</span> : null}
    </>
  );
  return go ? (
    <button type="button" onClick={go} className="flex w-full min-w-0 items-center gap-2.5 px-2.5 py-2 text-left hover:bg-muted/40" title="Open the thread">
      {inner}
    </button>
  ) : (
    <div className="flex min-w-0 items-center gap-2.5 px-2.5 py-2">{inner}</div>
  );
}

function SectionHead({ title, detail }: { title: string; detail?: string }) {
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[12.5px]">
      <span className="font-medium">{title}</span>
      {detail ? <span className="min-w-0 text-muted-foreground">{detail}</span> : null}
    </div>
  );
}

const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const fmtPct = (p: number) => `${p >= 10 ? Math.round(p) : Math.round(p * 10) / 10}%`;
function compact(n: number): string {
  if (n >= 1e6) return `${Math.round(n / 1e5) / 10}M`;
  if (n >= 1e3) return `${Math.round(n / 100) / 10}k`;
  return String(Math.round(n));
}
function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: amount >= 100 ? 0 : 2 }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}
