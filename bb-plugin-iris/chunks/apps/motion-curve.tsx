// MotionCurve (chunk "apps"): easings and springs, each moving the same square along the same
// track at the same time, so the difference is felt rather than read. All rows share one time
// axis: a longer curve takes longer here too. Math and code output live in core/motion.ts.

import { Glyph, InlineError, Shimmer, cn, str, useBound, useEnv, useRovingGroup, useWidth } from "@iris/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isPendingValue } from "../../core/evaluate";
import { CODE_KINDS, type CodeKind, type Curve, type Motion, answerFor, codeFor, describe, lengthOf, motionFrom, perceived, progressAt, reach, readCurves, settleMs, swings } from "../../core/motion";
import type { ViewProps } from "../../ui/render";
import { FOCUS } from "../agents-kit";

const prefersReduced = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const PILL = `iris-hit inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium ring-1 ring-border hover:bg-state-hover ${FOCUS}`;
const MARK = 22;

export function MotionCurveView({ props }: ViewProps) {
  const env = useEnv();
  const pending = isPendingValue(props.curves);
  const [box, width] = useWidth<HTMLDivElement>();
  const read = useMemo(() => (pending ? null : readCurves(props.curves)), [pending, props.curves]);
  const curves = read?.curves ?? [];
  const [bound, setBound, bind] = useBound(props);
  const tunes = props.tune === true || (!!bind && curves.length === 1);
  const picks = !!bind && curves.length > 1;
  const [local, setLocal] = useState(0);
  // What the sliders changed, by curve, so going back to one finds it as it was left.
  const [tuned, setTuned] = useState<Record<string, Motion>>({});
  const held = bound && typeof bound === "object" ? (bound as Record<string, unknown>).value : bound;
  const picked = bind ? curves.findIndex((c) => held != null && (c.value === String(held) || c.label === String(held))) : -1;
  const active = picked >= 0 ? picked : Math.min(local, Math.max(0, curves.length - 1));
  const heldMotion = picked >= 0 ? motionFrom(bound) : null;
  const shown: Curve[] = curves.map((c, k) => ({ ...c, motion: (k === picked ? heldMotion : null) ?? tuned[c.value] ?? c.motion }));
  const signature = JSON.stringify(shown.map((c) => c.motion));
  const drawn = useMemo(
    () => {
      const list = shown.map((c) => ({ at: progressAt(c.motion), length: lengthOf(c.motion), swings: swings(c.motion, lengthOf(c.motion)), time: settledIn(c.motion), reach: reach(c.motion) }));
      return { list, span: Math.max(...list.map((d) => d.length), 1), lo: Math.min(0, ...list.map((d) => d.reach[0])), hi: Math.max(1, ...list.map((d) => d.reach[1])) };
    },
    // The curves' numbers are their identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signature],
  );
  const marks = useRef<(HTMLElement | null)[]>([]);
  const dots = useRef<(SVGCircleElement | null)[]>([]);
  const [playing, setPlaying] = useState(false);
  const frame = useRef(0);

  const wide = width >= 520;
  const plotW = wide ? 116 : 96;
  const trackW = Math.max(60, wide ? width - 12 * 2 - plotW - 16 : width - 12 * 2 - plotW - 12);
  const travel = (trackW - MARK) / (drawn.hi - drawn.lo);
  const plotH = 52;
  const sx = useCallback((ms: number) => 4 + (ms / drawn.span) * (plotW - 8), [drawn.span, plotW]);
  const sy = useCallback((p: number) => plotH - 5 - ((p - drawn.lo) / (drawn.hi - drawn.lo)) * (plotH - 10), [drawn.lo, drawn.hi]);

  const place = useCallback(
    (ms: number) =>
      drawn.list.forEach((d, k) => {
        const p = ms >= d.length ? 1 : d.at(ms);
        const mark = marks.current[k];
        if (mark) mark.style.transform = `translateX(${((p - drawn.lo) * travel).toFixed(2)}px)`;
        const dot = dots.current[k];
        if (dot) {
          dot.setAttribute("cx", sx(Math.min(ms, d.length)).toFixed(2));
          dot.setAttribute("cy", sy(p).toFixed(2));
        }
      }),
    [drawn, travel, sx, sy],
  );
  const latest = useRef(place);
  latest.current = place;
  const span = useRef(drawn.span);
  span.current = drawn.span;

  const play = useCallback(() => {
    cancelAnimationFrame(frame.current);
    setPlaying(true);
    let from = 0;
    // A beat at the start, so the eye is there when it leaves.
    const wait = 180;
    latest.current(0);
    const step = (t: number) => {
      from ||= t;
      const ms = Math.max(0, t - from - wait);
      latest.current(ms);
      if (ms < span.current) frame.current = requestAnimationFrame(step);
      else setPlaying(false);
    };
    frame.current = requestAnimationFrame(step);
  }, []);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  // At rest every square stands at the end, where its curve leaves it.
  useEffect(() => {
    if (!playing) place(Infinity);
  }, [place, playing, width]);

  // Plays once when it is first seen, and never on its own for someone who asked for less motion.
  const ready = curves.length > 0 && width > 0 && !env.streaming;
  const began = useRef(false);
  useEffect(() => {
    const el = box.current;
    if (!ready || began.current || !el || prefersReduced()) return;
    if (typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting || began.current) return;
        began.current = true;
        io.disconnect();
        play();
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ready, play, box]);

  const pick = (k: number) => {
    setLocal(k);
    if (bind) setBound(answerFor(shown[k]));
  };
  const roving = useRovingGroup({ count: curves.length, active, orientation: "vertical", onMove: pick });
  if (!read) return <Shimmer className="h-40 w-full" />;
  if (!curves.length) return <InlineError error={new Error(read.problems[0])} context="<MotionCurve>" />;
  const current = shown[active];
  const change = (m: Motion) => {
    setTuned((t) => ({ ...t, [current.value]: m }));
    setLocal(active);
    if (bind) setBound(answerFor({ ...current, motion: m }));
  };
  const chooses = curves.length > 1;
  const reset = tuned[current.value] || heldMotion ? JSON.stringify(current.motion) !== JSON.stringify(curves[active].motion) : false;

  return (
    <div className="min-w-0">
      {read.problems.length ? <InlineError error={new Error(read.problems[0])} context="<MotionCurve>" /> : null}
      <div className="mb-2 flex min-w-0 items-center justify-between gap-3">
        <span className="min-w-0 text-[13px] font-medium [overflow-wrap:anywhere]">{str(props.title) ?? str(props.label)}</span>
        <button type="button" onClick={play} className={cn(PILL, "shrink-0")}>
          <Glyph name={began.current || playing ? "rotate-ccw" : "play"} size={13} />
          {chooses ? "Replay all" : "Replay"}
        </button>
      </div>
      <div ref={box} {...(chooses ? { role: "radiogroup", "aria-label": str(props.label) ?? str(props.title) ?? "Curves", ...roving.group } : {})} className="flex min-w-0 flex-col gap-1.5">
        {shown.map((c, k) => {
          const d = drawn.list[k];
          const on = chooses && k === active && (picks ? picked === k : true);
          const color = on || !chooses ? env.palette.accent : "color-mix(in oklab, var(--foreground) 55%, var(--card))";
          const Row = chooses ? "button" : "div";
          return (
            <Row
              key={c.value + k}
              {...(chooses ? { type: "button" as const, role: "radio", "aria-checked": on, "aria-label": `${c.label}, ${describe(c.motion)}, ${d.time}`, ...roving.item(k), onClick: () => pick(k) } : {})}
              className={cn("block w-full min-w-0 rounded-xl px-3 py-2.5 text-left", chooses && FOCUS, chooses && (on ? "iris-picked" : "ring-1 ring-border hover:bg-state-hover"), !chooses && "ring-1 ring-border")}
            >
              <span className="mb-1.5 flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                <span className="min-w-0 text-[13px] font-medium [overflow-wrap:anywhere]">{c.label}</span>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {describe(c.motion) === c.label ? "" : `${describe(c.motion)} · `}
                  {d.time}
                </span>
              </span>
              <span className="flex min-w-0 items-center" style={{ gap: wide ? 16 : 12 }}>
                {width > 0 ? (
                  <>
                    <svg width={plotW} height={plotH} aria-hidden className="block shrink-0">
                      <line x1={4} x2={plotW - 4} y1={sy(0)} y2={sy(0)} stroke="var(--border)" strokeWidth={1} />
                      <line x1={4} x2={plotW - 4} y1={sy(1)} y2={sy(1)} stroke="var(--border)" strokeWidth={1} strokeDasharray="3 4" />
                      <path d={curvePath(d, drawn.span, sx, sy)} fill="none" stroke={color} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
                      <circle ref={(el) => void (dots.current[k] = el)} r={3} fill={color} stroke="var(--card)" strokeWidth={1.5} />
                    </svg>
                    <span aria-hidden className="relative block shrink-0" style={{ width: trackW, height: MARK }}>
                      <span className="absolute rounded-full bg-muted" style={{ left: MARK / 2 - drawn.lo * travel, width: travel, top: MARK / 2 - 1, height: 2 }} />
                      <span ref={(el) => void (marks.current[k] = el)} className="absolute left-0 top-0 block" style={{ width: MARK, height: MARK, borderRadius: 6, background: color }} />
                    </span>
                  </>
                ) : (
                  <span style={{ height: plotH }} />
                )}
              </span>
              {c.note ? <span className="mt-1.5 block text-xs text-muted-foreground [overflow-wrap:anywhere]">{c.note}</span> : null}
            </Row>
          );
        })}
      </div>
      {tunes ? <Tune key={current.value} motion={current.motion} name={chooses ? current.label : null} onChange={change} onDone={play} onReset={reset ? () => change(curves[active].motion) : null} two={wide} /> : null}
      {props.code === false ? null : <Code motion={current.motion} name={chooses ? current.label : null} />}
    </div>
  );
}

const settledIn = (m: Motion) => {
  const ms = settleMs(m);
  return ms === null ? "never settles" : `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
};

function curvePath({ at, length, swings: turns }: { at: (ms: number) => number; length: number; swings: number }, span: number, sx: (ms: number) => number, sy: (p: number) => number): string {
  const n = Math.max(80, Math.min(1200, Math.ceil(turns * 20)));
  let d = "";
  for (let k = 0; k <= n; k++) {
    const t = (length * k) / n;
    d += `${k ? "L" : "M"}${sx(t).toFixed(1)} ${sy(at(t)).toFixed(1)}`;
  }
  return length < span ? `${d}L${sx(span).toFixed(1)} ${sy(1).toFixed(1)}` : d;
}

function Tune({ motion, name, onChange, onDone, onReset, two }: { motion: Motion; name: string | null; onChange: (m: Motion) => void; onDone: () => void; onReset: (() => void) | null; two: boolean }) {
  const fields: { label: string; min: number; max: number; step: number; value: number; unit?: string; set: (v: number) => Motion }[] =
    motion.kind === "spring"
      ? [
          { label: "Stiffness", min: 10, max: 1000, step: 5, value: motion.stiffness, set: (v) => ({ ...motion, stiffness: v }) },
          { label: "Damping", min: 1, max: 100, step: 0.5, value: motion.damping, set: (v) => ({ ...motion, damping: v }) },
          { label: "Mass", min: 0.1, max: 5, step: 0.1, value: motion.mass, set: (v) => ({ ...motion, mass: v }) },
        ]
      : [
          { label: "Duration", min: 50, max: 2000, step: 10, value: motion.duration, unit: " ms", set: (v) => ({ ...motion, duration: v }) },
          ...(["x1", "y1", "x2", "y2"] as const).map((label, i) => ({ label, min: i % 2 ? -1 : 0, max: i % 2 ? 2 : 1, step: 0.01, value: motion.points[i], set: (v: number): Motion => ({ ...motion, points: motion.points.map((p, j) => (j === i ? v : p)) as typeof motion.points }) })),
        ];
  const feel = motion.kind === "spring" ? perceived(motion) : null;
  return (
    <div className="mt-3.5">
      <div style={{ minHeight: 24 }} className="mb-1.5 flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <span className="min-w-0 [overflow-wrap:anywhere]">
          Tune{name ? ` ${name}` : ""}
          {feel ? <span className="tabular-nums">{` · duration ${(feel.durationMs / 1000).toFixed(2)} s, bounce ${feel.bounce.toFixed(2)}`}</span> : null}
        </span>
        {onReset ? (
          <button type="button" onClick={onReset} className={cn("iris-hit rounded px-1 font-medium text-foreground hover:bg-state-hover", FOCUS)}>
            Reset
          </button>
        ) : null}
      </div>
      <div className="grid gap-x-5 gap-y-1.5" style={{ gridTemplateColumns: two ? "repeat(2, minmax(0, 1fr))" : "minmax(0, 1fr)" }}>
        {fields.map((f) => (
          <label key={f.label} className="flex min-w-0 items-center gap-2.5 text-[12.5px]">
            <span className="shrink-0 text-muted-foreground" style={{ width: 62 }}>
              {f.label}
            </span>
            <input
              type="range"
              min={Math.min(f.min, f.value)}
              max={Math.max(f.max, f.value)}
              step={f.step}
              value={f.value}
              onChange={(e) => onChange(f.set(Number(e.target.value)))}
              // It moves once the hand lets go: a replay on every step would never get anywhere.
              onPointerUp={onDone}
              onKeyUp={(e) => (e.key.startsWith("Arrow") || e.key === "Home" || e.key === "End" || e.key.startsWith("Page")) && onDone()}
              className="iris-range min-w-0 flex-1"
              style={{ ["--iris-fill" as string]: `${((f.value - Math.min(f.min, f.value)) / (Math.max(f.max, f.value) - Math.min(f.min, f.value) || 1)) * 100}%` }}
            />
            <output className="shrink-0 text-right font-medium tabular-nums" style={{ width: 56 }}>
              {Number(f.value.toFixed(2))}
              {f.unit}
            </output>
          </label>
        ))}
      </div>
    </div>
  );
}

function Code({ motion, name }: { motion: Motion; name: string | null }) {
  const env = useEnv();
  const [kind, setKind] = useState<CodeKind>("CSS");
  const roving = useRovingGroup({ count: CODE_KINDS.length, active: CODE_KINDS.indexOf(kind), onMove: (k) => setKind(CODE_KINDS[k]) });
  const code = codeFor(motion, kind);
  return (
    <div className="mt-3.5 min-w-0">
      <div className="mb-1.5 flex min-w-0 flex-wrap items-center gap-2">
        <div role="tablist" aria-label={`Code${name ? ` for ${name}` : ""}`} {...roving.group} className="inline-flex gap-0.5 rounded-full bg-muted/70 p-0.5">
          {CODE_KINDS.map((k, i) => (
            <button key={k} type="button" role="tab" aria-selected={k === kind} {...roving.item(i)} onClick={() => setKind(k)} className={cn("iris-hit inline-flex h-7 items-center rounded-full px-3 text-[13px]", FOCUS, k === kind ? "bg-card font-medium text-foreground shadow-[0_0_0_1px_var(--border)]" : "text-muted-foreground hover:text-foreground")}>
              {k}
            </button>
          ))}
        </div>
        {name ? <span className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{name}</span> : null}
        <button type="button" onClick={() => env.perform([{ $iris: "action", kind: "copy", args: [code] }])} className={cn(PILL, "ml-auto")}>
          <Glyph name="copy" size={13} />
          Copy
        </button>
      </div>
      <pre role="tabpanel" aria-label={kind} className="whitespace-pre-wrap rounded-lg bg-muted/50 px-2.5 py-2 font-mono text-[11.5px] leading-[1.55] [overflow-wrap:anywhere]">
        {code}
      </pre>
    </div>
  );
}
