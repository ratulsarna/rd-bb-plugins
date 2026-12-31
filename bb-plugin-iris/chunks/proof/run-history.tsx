// RunHistory (chunk "proof"): a strip of runs per job, oldest left. A bar's height is how long the
// run took; its color and the mark under it are the result. Above it the streak and the success
// rate, below it where the job broke and what changed there; a run opens to its details. The
// reading and the arithmetic live in core/runhistory.ts.

import { Glyph, InlineError, Shimmer, cn, num, str, useEnv, useRovingGroup, useWidth } from "@iris/ui";
import { useMemo, useState } from "react";
import { IrisError, isPendingValue } from "../../core/evaluate";
import { formatValue } from "../../core/format";
import { type JobHistory, type Run, type RunResult, barHeights, rateLabel, runHistory, streakLine } from "../../core/runhistory";
import type { Tone } from "../../ui/palette";
import type { ViewProps } from "../../ui/render";
import { Caption, FOCUS, Fold, LINK, Nothing, Problems, Rich, WRAP, tint, useMore, useOpen } from "./kit";

const LOOK: Record<RunResult, { tone: Tone; icon: string; label: string }> = {
  passed: { tone: "good", icon: "circle-check", label: "Passed" },
  failed: { tone: "bad", icon: "circle-x", label: "Failed" },
  canceled: { tone: "neutral", icon: "circle-slash", label: "Canceled" },
  skipped: { tone: "neutral", icon: "circle-minus", label: "Skipped" },
  running: { tone: "info", icon: "circle-dashed", label: "Running" },
  unknown: { tone: "neutral", icon: "circle-dashed", label: "Unknown result" },
};
const BAR = 32;
const MARK = 10;
/** A bar's room at most: a few runs stay a small strip instead of a row of blocks. */
const CELL = 28;

const when = (at: number) => formatValue(at, "datetime");
const took = (ms: number) => formatValue(ms, "ms");

type Read = { status: "loading" | "missing" } | { status: "error"; error: Error } | { status: "ok"; value: unknown };

/** The runs from the prop, or from a file read again as it grows. */
function useRuns(props: Record<string, unknown>): Read {
  const env = useEnv();
  const file = str(props.file);
  if (file) {
    try {
      const value = env.runtime.loadLive(file);
      return isPendingValue(value) ? { status: "loading" } : { status: "ok", value };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (/file not found/.test(message)) return { status: "missing" };
      return { status: "error", error: new Error(e instanceof IrisError ? message.replace(/^load\("[^"]*"\): /, "") : message) };
    }
  }
  return isPendingValue(props.runs) || (Array.isArray(props.runs) && props.runs.some(isPendingValue)) ? { status: "loading" } : { status: "ok", value: props.runs };
}

export function RunHistoryView({ props }: ViewProps) {
  const { palette } = useEnv();
  const read = useRuns(props);
  const value = read.status === "ok" ? read.value : undefined;
  const limit = num(props.limit);
  const model = useMemo(() => (read.status === "ok" ? runHistory(value, limit) : null), [read.status, value, limit]);
  const [shown, more] = useMore(model?.jobs.length ?? 0, 8, "jobs");
  const [ref, width] = useWidth<HTMLDivElement>();
  const file = str(props.file);
  const title = str(props.title);
  if (read.status === "loading") return <Shimmer className="h-32" />;
  if (read.status === "missing")
    return (
      <div className="flex min-w-0 items-center gap-2 py-3 text-[13px] text-muted-foreground">
        <span className="iris-pulse size-1.5 shrink-0 rounded-full" style={{ background: palette.accent }} aria-hidden />
        <span style={WRAP}>Waiting for {file?.split("/").pop()}</span>
      </div>
    );
  if (read.status === "error" || !model) return <InlineError error={read.status === "error" ? read.error : new Error("no runs")} context="<RunHistory>" />;
  if (!model.jobs.length)
    return (
      <div>
        <Caption title={title} />
        <Nothing>No runs yet</Nothing>
        <Problems items={model.problems} />
      </div>
    );
  const many = model.jobs.length > 1;
  const broken = model.jobs.filter((j) => j.state === "failed").length;
  const tally = many ? (
    <span>
      {broken ? <span style={{ color: palette.tone.bad }}>{broken} failing</span> : "None failing"} of {model.jobs.length} jobs
    </span>
  ) : null;
  return (
    <div ref={ref} className="min-w-0">
      {title ? <Caption title={title}>{tally}</Caption> : tally ? <div className="mb-1 text-xs text-muted-foreground">{tally}</div> : null}
      <ul className="min-w-0 [&>li+li]:border-t [&>li+li]:border-border/70">
        {model.jobs.slice(0, shown).map((j) => (
          <li key={j.name} className={cn("min-w-0", many && "py-3")}>
            <Job job={j} width={width} many={many} />
          </li>
        ))}
      </ul>
      {more}
      <Problems items={model.problems} />
    </div>
  );
}

function Job({ job: j, width, many }: { job: JobHistory; width: number; many: boolean }) {
  const { palette } = useEnv();
  const [picked, setPicked] = useState<number | null>(null);
  // At most one bar per 9 px; a narrow card shows the latest ones and says so.
  const fit = width ? Math.max(5, Math.floor(width / 9)) : j.runs.length;
  const cut = Math.max(0, j.runs.length - fit);
  const older = j.hidden + cut;
  const selected = picked !== null && j.runs[picked] ? picked : null;
  const pick = (k: number | null) => setPicked(k === null ? null : Math.max(0, Math.min(j.runs.length - 1, k)));
  const tone: Tone = j.state === "failed" ? "bad" : j.state === "passed" ? "good" : "neutral";
  const color = tone === "neutral" ? "var(--muted-foreground)" : palette.tone[tone];
  const name = (r: Run) => (r.at !== undefined ? when(r.at) : r.label);
  const first = `${name(j.runs[cut])}${older ? `, ${older} older not shown` : ""}`;
  const last = j.runs.length - cut > 1 ? name(j.runs[j.runs.length - 1]) : "";
  // The dates sit under the first and the last bar; under a short strip they read as one line.
  const cell = width ? Math.min(CELL, width / (j.runs.length - cut)) : CELL;
  const strip = cell * (j.runs.length - cut);
  const apart = strip > (first.length + last.length) * 6.5 + 12;
  return (
    <section className="min-w-0" aria-label={j.name || undefined}>
      {j.name ? (
        <div className="mb-0.5 text-[13px] font-medium leading-snug" style={WRAP}>
          {j.name}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
        <span className={cn("inline-flex items-center gap-1.5 font-semibold tracking-[-0.01em]", many ? "text-[13px]" : "text-[14.5px]")} style={{ color }}>
          <Glyph name={j.state === "failed" ? "circle-x" : j.state === "passed" ? "circle-check" : "circle-dashed"} size={many ? 14 : 16} />
          {streakLine(j)}
        </span>
        <span className="text-xs tabular-nums text-muted-foreground">
          {[rateLabel(j), j.runs.length > 1 ? `${j.runs.length} runs` : "", j.typicalMs !== null ? `usually ${took(j.typicalMs)}` : ""].filter(Boolean).join(" · ")}
        </span>
      </div>
      <Strip job={j} from={cut} cell={cell} selected={selected} onPick={pick} />
      {last && apart ? (
        <div className="mt-1 flex justify-between gap-3 text-[11px] text-muted-foreground" style={{ width: strip, maxWidth: "100%" }}>
          <span>{first}</span>
          <span className="text-right">{last}</span>
        </div>
      ) : (
        <div className="mt-1 text-[11px] text-muted-foreground">{last ? `${first} to ${last}` : first}</div>
      )}
      <Story job={j} onPick={pick} />
      {selected !== null ? <Detail job={j} index={selected} onPick={pick} /> : null}
    </section>
  );
}

function Strip({ job, from, cell, selected, onPick }: { job: JobHistory; from: number; cell: number; selected: number | null; onPick: (k: number | null) => void }) {
  const { palette } = useEnv();
  const runs = job.runs.slice(from);
  const heights = useMemo(() => barHeights(job.runs), [job.runs]);
  const timed = heights.some((h) => h !== null);
  const roving = useRovingGroup({ count: runs.length, active: selected === null ? runs.length - 1 : selected - from, onMove: (k) => onPick(k + from) });
  const paint = (r: RunResult) =>
    r === "passed" ? { background: tint(palette.tone.good, 60) } : r === "failed" ? { background: palette.tone.bad } : r === "running" ? { boxShadow: `inset 0 0 0 1.5px ${palette.tone.info}` } : { boxShadow: "inset 0 0 0 1px color-mix(in oklab, var(--muted-foreground) 60%, transparent)" };
  return (
    <div role="toolbar" aria-label={`Runs${job.name ? ` of ${job.name}` : ""}, oldest first`} className="mt-2 flex min-w-0" {...roving.group}>
      {runs.map((r, k) => {
        const h = heights[k + from];
        const on = selected === k + from;
        return (
          <button
            key={k}
            type="button"
            {...roving.item(k)}
            aria-pressed={on}
            aria-label={`${r.label}: ${describe(r)}`}
            title={`${r.label}: ${describe(r)}`}
            onClick={() => onPick(on ? null : k + from)}
            className={cn("flex shrink-0 flex-col items-center justify-end rounded hover:bg-state-hover", on && "bg-muted", FOCUS)}
            style={{ width: cell, height: BAR + MARK + 6, paddingInline: cell > 12 ? 2 : 1 }}
          >
            <span className={cn("block w-full rounded-[3px]", r.result === "running" && "iris-pulse")} style={{ height: timed ? Math.max(5, Math.round((h ?? 0) * BAR)) : 18, ...paint(r.result) }} />
            <span className="grid w-full place-items-center" style={{ height: MARK }} aria-hidden>
              <Mark result={r.result} color={r.result === "failed" ? palette.tone.bad : r.result === "running" ? palette.tone.info : "var(--muted-foreground)"} />
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** What tells results apart without color: a cross, a dash, a ring, a dot; a pass has none. */
function Mark({ result, color }: { result: RunResult; color: string }) {
  if (result === "passed") return null;
  return (
    <svg width="7" height="7" viewBox="0 0 8 8" fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round">
      {result === "failed" ? <path d="M1.5 1.5l5 5M6.5 1.5l-5 5" /> : result === "running" ? <circle cx="4" cy="4" r="2.6" /> : result === "unknown" ? <circle cx="4" cy="4" r="0.8" fill={color} /> : <path d="M1.5 4h5" />}
    </svg>
  );
}

function describe(r: Run): string {
  return [LOOK[r.result].label.toLowerCase(), r.at !== undefined ? when(r.at) : "", r.ms !== undefined ? took(r.ms) : ""].filter(Boolean).join(", ");
}

/** Where it broke, what changed there, and what fixed it. */
function Story({ job: j, onPick }: { job: JobHistory; onPick: (k: number) => void }) {
  const link = (k: number) => (
    <button type="button" onClick={() => onPick(k)} className={cn("iris-hit rounded-sm font-medium text-foreground", LINK)}>
      {j.runs[k].label}
    </button>
  );
  const change = (r: Run) => {
    const words = r.note ?? r.message;
    return (
      <>
        {words ? (
          <>
            : <Rich text={words.split("\n")[0]} />
          </>
        ) : null}
        {r.commit ? " " : null}
        {r.commit ? <span className="font-mono text-[11.5px]">{r.commit}</span> : null}
      </>
    );
  };
  if (j.state === "failed" && j.broke === null) {
    if (j.streak < 2) return null;
    return <p className="mt-1.5 text-[12.5px] leading-snug text-muted-foreground">{j.open ? "No passing run is known." : "Broke before the runs shown."}</p>;
  }
  if (j.broke === null) return null;
  const broke = j.runs[j.broke];
  return (
    <p className="mt-1.5 text-[12.5px] leading-snug text-muted-foreground [text-wrap:pretty]" style={WRAP}>
      {j.state === "failed" ? "Broke at " : "Last broke at "}
      {link(j.broke)}
      {change(broke)}
      {j.state === "failed" && j.lastGood !== null && j.lastGood < j.broke - 1 ? <>. Last passed at {link(j.lastGood)}.</> : null}
      {j.fixed !== null ? (
        <>
          . Fixed at {link(j.fixed)}
          {change(j.runs[j.fixed])}
        </>
      ) : null}
    </p>
  );
}

function Detail({ job: j, index, onPick }: { job: JobHistory; index: number; onPick: (k: number | null) => void }) {
  const { palette } = useEnv();
  const open = useOpen();
  const r = j.runs[index];
  const look = LOOK[r.result];
  const color = look.tone === "neutral" ? "var(--muted-foreground)" : palette.tone[look.tone];
  const nav = cn("iris-hit grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-state-hover hover:text-foreground disabled:opacity-40 pointer-coarse:size-10", FOCUS);
  const usual = j.typicalMs !== null && r.ms !== undefined && Math.abs(r.ms - j.typicalMs) > j.typicalMs * 0.25;
  return (
    <div className="mt-2 flex min-w-0 items-start gap-2.5 rounded-lg bg-muted/50 py-2 pl-3 pr-2" role="region" aria-label={`Run ${r.label}`}>
      <Glyph name={look.icon} size={15} color={color} className="mt-0.5" />
      <div className="min-w-0 flex-1 text-[12.5px] leading-snug">
        <div>
          <span className="font-medium">{r.label}</span> <span style={{ color }}>{look.label}</span>
          <span className="tabular-nums text-muted-foreground">
            {r.at !== undefined ? ` · ${when(r.at)}` : ""}
            {r.ms !== undefined ? ` · ${took(r.ms)}${usual ? ` (usually ${took(j.typicalMs!)})` : ""}` : ""}
          </span>
        </div>
        {r.note ? (
          <p className="mt-0.5 [text-wrap:pretty]" style={WRAP}>
            <Rich text={r.note} />
          </p>
        ) : null}
        {r.commit || r.branch ? (
          <div className="mt-0.5 font-mono text-[11.5px] text-muted-foreground" style={WRAP}>
            {[r.commit, r.branch].filter(Boolean).join(" on ")}
          </div>
        ) : null}
        {r.message ? (
          <div className="mt-1 font-mono text-[11.5px] text-muted-foreground">
            <Fold text={r.message} label="message" />
          </div>
        ) : null}
        {r.url && /^https:/i.test(r.url) ? (
          <button type="button" onClick={() => open({ url: r.url })} className={cn("iris-hit mt-1 inline-flex items-center gap-1 rounded-sm text-muted-foreground", LINK)}>
            <Glyph name="external-link" size={12} />
            Open the run
          </button>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center">
        <button type="button" className={nav} disabled={index === 0} onClick={() => onPick(index - 1)} aria-label="Older run">
          <Glyph name="chevron-left" size={15} />
        </button>
        <button type="button" className={nav} disabled={index === j.runs.length - 1} onClick={() => onPick(index + 1)} aria-label="Newer run">
          <Glyph name="chevron-right" size={15} />
        </button>
        <button type="button" className={nav} onClick={() => onPick(null)} aria-label="Close">
          <Glyph name="x" size={14} />
        </button>
      </div>
    </div>
  );
}
