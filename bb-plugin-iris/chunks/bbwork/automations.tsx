// Automations: scheduled jobs with their schedule in plain words, the next run counting down, the
// last result and a strip of recent runs. Parsing lives in core/automations.ts.

import { useId, useMemo, useState } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Glyph, Shimmer, cn, str, useEnv, useNow, useWidth } from "@iris/ui";
import { type Automation, type AutomationRun, RUN_LABEL, type RunStatus, automationsRollup, durationText, foreignZone, readAutomations, runsText } from "../../core/automations";
import { isPendingValue } from "../../core/evaluate";
import { ageText } from "../../core/thread-status";
import { clockLabel, countdownText, spanText } from "../../core/when";
import type { ViewProps } from "../../ui/render";
import { Chevron, FOCUS, Nothing, tint } from "../agents-kit";
import { DataProblems, LIST, MoreButton, NOT_READ, ROW_FOCUS, Summary, Unavailable, glue, moreText, readLive, sentence, usePaged } from "./kit";

const FIRST = 10;
const STRIP = 16;
const WIDE = 520;
const STATUS_ICON: Record<RunStatus, string> = { passed: "circle-check", failed: "circle-x", running: "circle-dashed", skipped: "circle-minus", unknown: "circle" };

export function AutomationsView({ props }: ViewProps) {
  const env = useEnv();
  const file = str(props.file);
  const read = file ? readLive(env, file) : isPendingValue(props.items) ? { ...NOT_READ, loading: true } : { ...NOT_READ, value: props.items };
  const [box, width] = useWidth<HTMLDivElement>();
  const slow = useNow(10_000, { ref: box });
  const model = useMemo(() => readAutomations(read.value, { now: Math.max(slow, Date.now() - 10_000), tz: props.tz, live: Boolean(file) }), [read.value, props.tz, slow]);
  // Seconds matter only in the last two minutes: the clock ticks each second just then.
  const near = model.items.some((a) => a.next !== null && !a.overdue && a.next - slow < 130_000);
  const fast = useNow(1000, { ref: box, on: near });
  const now = near ? Math.max(slow, fast) : slow;
  const { shown, more, next } = usePaged(model.items.length, FIRST);
  if (read.loading) return <Shimmer className="h-40" />;
  if (read.error) return <Unavailable>{sentence(read.error)}</Unavailable>;
  if (read.value === undefined) return env.streaming ? <Shimmer className="h-40" /> : <Unavailable>Automations needs items or a file with scheduled jobs.</Unavailable>;
  const { items, problems } = model;
  const first = Math.min(...items.map((a) => (a.next !== null && !a.overdue ? a.next : Infinity)));
  return (
    <div ref={box} className="min-w-0">
      {items.length ? (
        <Summary title={str(props.title)} aside={Number.isFinite(first) ? `Next in ${countdownText(first - now)}` : null}>
          {glue(automationsRollup(items))}
        </Summary>
      ) : problems.length ? null : (
        <Nothing>No automations</Nothing>
      )}
      {items.length ? (
        <ul className={LIST}>
          {items.slice(0, shown).map((a, k) => (
            <Job key={`${a.project ?? ""}${a.name}${k}`} a={a} now={now} wide={width >= WIDE} />
          ))}
        </ul>
      ) : null}
      {more ? <MoreButton onClick={next}>{moreText(more)}</MoreButton> : null}
      <DataProblems items={problems} />
    </div>
  );
}

const lastText = (r: AutomationRun, now: number) => (r.status === "running" ? `Running${r.at ? ` for ${spanText(Math.max(0, now - r.at))}` : ""}` : [RUN_LABEL[r.status], r.at ? ageText(r.at, now) : ""].filter(Boolean).join(" "));

function Job({ a, now, wide }: { a: Automation; now: number; wide: boolean }) {
  const { palette } = useEnv();
  const tone = palette.tone;
  const [open, setOpen] = useState(false);
  const panel = useId();
  const zone = foreignZone(a.zone);
  const status: RunStatus | null = a.last?.status ?? null;
  const icon = !a.enabled ? "pause" : status ? STATUS_ICON[status] : "circle-dashed";
  const color = !a.enabled ? undefined : status === "failed" ? tone.bad : status === "passed" ? tone.good : status === "running" ? tone.info : undefined;
  const details = a.runs.length > 0 || a.last !== null || a.source !== null;
  const strip = a.runs.length > 1 ? <Strip runs={a.runs} /> : null;
  const last = <span style={status === "failed" ? { color: tone.bad } : undefined}>{a.last ? lastText(a.last, now) : a.enabled ? "No run yet" : ""}</span>;
  const when = !a.enabled ? (
    <span className="text-muted-foreground">Paused</span>
  ) : a.overdue && a.next !== null ? (
    <span style={{ color: tone.warn }}>Overdue</span>
  ) : a.next !== null ? (
    a.next <= now ? "Due now" : `in ${countdownText(a.next - now)}`
  ) : status === "running" ? (
    "Running now"
  ) : null;
  const clock = a.enabled && a.next !== null ? (a.overdue ? `was due ${clockLabel(a.next, now)}` : clockLabel(a.next, now)) : null;
  const body = (
    <>
      <Glyph name={icon} size={15} color={color} className={cn("mt-0.5 shrink-0", !color && "text-muted-foreground")} />
      <span className="min-w-0 flex-1">
        <span className={cn("block break-words text-[13px] font-medium leading-snug", !a.enabled && "text-muted-foreground")}>{a.name}</span>
        <span className="mt-0.5 block break-words text-[11.5px] leading-snug text-muted-foreground">{[a.schedule ?? "No schedule", zone, a.project].filter(Boolean).join(" · ")}</span>
        {!wide ? (
          <span className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] leading-snug text-muted-foreground">
            {strip}
            {last}
          </span>
        ) : null}
      </span>
      {wide ? (
        <span className="flex shrink-0 flex-col items-start gap-1 text-[11.5px] leading-snug text-muted-foreground" style={{ width: 148 }}>
          {strip}
          {last}
        </span>
      ) : null}
      <span className="shrink-0 text-right text-[12.5px] tabular-nums leading-snug" style={{ width: wide ? 112 : undefined }}>
        <span className="block">{when}</span>
        {clock ? <span className="mt-0.5 block text-[11.5px] text-muted-foreground">{clock}</span> : null}
      </span>
      {details ? <Chevron open={open} className="mt-[3px]" /> : wide ? <span style={{ width: 13 }} /> : null}
    </>
  );
  return (
    <li>
      {details ? (
        <button type="button" aria-expanded={open} aria-controls={open ? panel : undefined} onClick={() => setOpen(!open)} className={cn("flex w-full min-w-0 items-start gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-muted/40", ROW_FOCUS)}>
          {body}
        </button>
      ) : (
        <div className="flex min-w-0 items-start gap-2.5 px-2.5 py-2">{body}</div>
      )}
      {open && details ? <Runs id={panel} a={a} now={now} /> : null}
    </li>
  );
}

/** Recent runs, oldest on the left: height is how long each took, color only for what went wrong or runs now. */
function Strip({ runs }: { runs: AutomationRun[] }) {
  const { palette } = useEnv();
  const tone = palette.tone;
  const shown = runs.slice(-STRIP);
  const top = Math.max(1, ...shown.map((r) => r.durationMs ?? 0));
  return (
    <span role="img" aria-label={runsText(shown)} title={runsText(shown)} className="inline-flex shrink-0 items-end" style={{ height: 16, gap: 2 }}>
      {shown.map((r, k) => {
        // A run without a duration stands at half height: it says pass or fail, not how long.
        const h = r.status === "skipped" ? 4 : r.durationMs === null ? 9 : 5 + Math.round((r.durationMs / top) * 11);
        const style = r.status === "skipped" ? { boxShadow: `inset 0 0 0 1px ${tint("var(--foreground)", 35)}` } : { background: r.status === "failed" ? tone.bad : r.status === "running" ? tone.info : tint("var(--foreground)", 28) };
        return <span key={k} className={cn(r.status === "running" && "iris-pulse")} style={{ width: 5, height: h, borderRadius: 1.5, ...style }} />;
      })}
    </span>
  );
}

const FIRST_RUNS = 6;

function Runs({ id, a, now }: { id: string; a: Automation; now: number }) {
  const env = useEnv();
  const navigate = useBbNavigate();
  const tone = env.palette.tone;
  const runs = a.runs.length ? [...a.runs].reverse() : a.last ? [a.last] : [];
  const { shown, more, next } = usePaged(runs.length, FIRST_RUNS);
  return (
    <div id={id} className="border-t border-border bg-muted/20 px-2.5 py-2 text-xs">
      {runs.length ? (
        <ul className="space-y-1.5">
          {runs.slice(0, shown).map((r, k) => {
            const go = r.url ? () => env.perform([{ $iris: "action", kind: "openUrl", args: [r.url as string] }]) : r.threadId && r.threadId !== env.threadId && env.threadId ? () => navigate.toThread(r.threadId as string) : null;
            const color = r.status === "failed" ? tone.bad : r.status === "passed" ? tone.good : r.status === "running" ? tone.info : undefined;
            return (
              <li key={k} className="flex min-w-0 items-start gap-2">
                <Glyph name={STATUS_ICON[r.status]} size={13} color={color} className={cn("mt-px shrink-0", !color && "text-muted-foreground")} />
                <span className="min-w-0 flex-1">
                  <span>{RUN_LABEL[r.status]}</span>
                  {r.at ? <span className="text-muted-foreground"> {clockLabel(r.at, now)}</span> : null}
                  {r.note ? <span className="block break-words text-muted-foreground">{r.note}</span> : null}
                  {go ? (
                    <button type="button" onClick={go} className={cn("iris-hit block rounded-md text-muted-foreground hover:text-foreground hover:underline", FOCUS)}>
                      {r.url ? "Open the run" : "Open the thread"}
                    </button>
                  ) : null}
                </span>
                {r.durationMs !== null ? <span className="shrink-0 tabular-nums text-muted-foreground">{durationText(r.durationMs)}</span> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {more ? <MoreButton onClick={next}>{moreText(more)}</MoreButton> : null}
      {a.source ? <div className={cn("break-words font-mono text-[11.5px] text-muted-foreground", runs.length > 0 && "mt-2")}>{[a.source, a.zone].filter(Boolean).join("  ")}</div> : null}
    </div>
  );
}
