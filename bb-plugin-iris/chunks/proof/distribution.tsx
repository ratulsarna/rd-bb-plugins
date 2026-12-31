// Distribution (chunk "proof"): each series on its own row over one shared scale, as points, a
// histogram or a box, with the median and p90 marked. The arrow keys read it stop by stop, as
// Chart does. The statistics and the binning live in core/distribution.ts; nothing is smoothed.

import { Glyph, InlineError, Shimmer, cn, fmt, str, toneColor, useEnv, useRovingGroup, useWidth } from "@iris/ui";
import { useMemo, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { betterWay } from "../../core/better";
import { type Bin, type Change, type Domain, type Form, type Quantiles, type Series, bins, changeWords, changes, distribution, domain, niceTicks, pickForm, stackPoints } from "../../core/distribution";
import { isPendingValue } from "../../core/evaluate";
import type { Palette } from "../../ui/palette";
import type { ViewProps } from "../../ui/render";
import { Caption, FOCUS, Nothing, Problems, WRAP } from "./kit";

/** Room at each side of a plot, so a point on the edge draws whole. */
const PAD = 8;
/** The band above a row that names the median and p90 lines. */
const TAGS = 15;
/** Above the tallest bar, for its count. */
const HEAD = 14;
const MAX_RINGS = 60;
/** From one row of points to the next; more rows than fit in a tall strip move closer together. */
const DOT = 9;
const STRIP_ROWS = 81;
const STRIP_TALL = 98;

const STATS: { key: keyof Quantiles; label: string }[] = [
  { key: "min", label: "Lowest" },
  { key: "p25", label: "p25" },
  { key: "median", label: "Median" },
  { key: "p75", label: "p75" },
  { key: "p90", label: "p90" },
  { key: "p95", label: "p95" },
  { key: "p99", label: "p99" },
  { key: "max", label: "Highest" },
];

/** One place the pointer or the arrow keys can stop: a bin, a point or a quantile. */
interface Stop {
  /** Where the readout sits, in values. */
  at: number;
  title: string;
  lines: { series: number; text: string }[];
  bin?: number;
  point?: [series: number, index: number];
  stat?: keyof Quantiles;
}

interface Plot {
  form: Form;
  d: Domain;
  bins: Bin[];
  stops: Stop[];
  x: (v: number) => number;
  /** Rows a point sits from the middle, per series, for a strip. */
  rows: number[][];
}

const plural = (n: number, one: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;

function plot(series: Series[], form: Form, width: number, show: (v: number) => string): Plot {
  let d = domain(series);
  let list: Bin[] = [];
  if (form === "histogram") {
    list = bins(series, d, Math.floor((width - PAD * 2) / 9));
    d = { ...d, lo: list[0].lo, hi: list[list.length - 1].hi };
  }
  const span = d.hi - d.lo || 1;
  const x = (v: number) => PAD + ((Math.max(d.lo, Math.min(d.hi, v)) - d.lo) / span) * Math.max(1, width - PAD * 2);
  const stops: Stop[] = [];
  if (form === "histogram") {
    const whole = series.every((s) => s.points.every((p) => Number.isInteger(p.v)));
    list.forEach((b, k) =>
      stops.push({
        at: (b.lo + b.hi) / 2,
        bin: k,
        title: whole && b.hi - b.lo === 1 ? show(b.lo) : `${show(b.lo)} to ${show(b.hi)}`,
        lines: series.map((s, i) => ({ series: i, text: `${b.counts[i].toLocaleString("en-US")} (${percent(b.counts[i] / s.points.length)})` })),
      }),
    );
  } else if (form === "strip") {
    series.forEach((s, i) => s.points.forEach((p, k) => stops.push({ at: p.v, point: [i, k], title: show(p.v), lines: [{ series: i, text: p.label ?? `${k + 1} of ${s.points.length}` }] })));
    stops.sort((a, b) => a.at - b.at || a.point![0] - b.point![0]);
  } else
    for (const { key, label } of STATS) {
      const has = series.flatMap((s, i) => (s.q[key] === undefined ? [] : [{ series: i, text: show(s.q[key]!) }]));
      if (has.length) stops.push({ at: series[has[0].series].q[key]!, stat: key, title: label, lines: has });
    }
  return { form, d, bins: list, stops, x, rows: form === "strip" ? series.map((s) => stackPoints(s.points.map((p) => x(p.v)), DOT, STRIP_ROWS)) : [] };
}

function percent(share: number): string {
  const p = share * 100;
  return `${p > 0 && p < 1 ? "under 1" : p > 99 && p < 100 ? "over 99" : Math.round(p)}%`;
}

export function DistributionView({ props }: ViewProps) {
  const { palette } = useEnv();
  const pending = [props.values, props.series].some((v) => isPendingValue(v) || (Array.isArray(v) && v.some(isPendingValue)) || (!!v && typeof v === "object" && Object.values(v).some(isPendingValue)));
  const value = str(props.value);
  const by = str(props.by);
  const model = useMemo(() => (pending ? null : distribution({ values: props.values, series: props.series, value, by })), [pending, props.values, props.series, value, by]);
  const [ref, width] = useWidth<HTMLDivElement>();
  const [view, setView] = useState<"chart" | "table">("chart");
  const [hover, setHover] = useState<number | null>(null);
  const [kbd, setKbd] = useState<number | null>(null);
  const series = useMemo(() => model?.series ?? [], [model]);
  const format = props.format ?? model?.format;
  const unit = str(props.unit);
  const formatKey = typeof format === "object" ? JSON.stringify(format) : format;
  const show = useMemo(() => (v: number) => `${fmt(v, format)}${unit && !format ? ` ${unit}` : ""}`, [formatKey, unit]); // eslint-disable-line react-hooks/exhaustive-deps
  const form = pickForm(series, str(props.type));
  const p = useMemo(() => (series.length && width ? plot(series, form, width, show) : null), [series, form, width, show]);
  const views = ["chart", "table"] as const;
  const tabs = useRovingGroup({ count: 2, active: views.indexOf(view), onMove: (i) => setView(views[i]) });
  if (!model) return <Shimmer className="h-40" />;
  const title = str(props.title);
  if (!series.length)
    return model.problems.length ? (
      <InlineError error={new Error(model.problems[0])} context="<Distribution>" />
    ) : (
      <div>
        <Caption title={title} />
        <Nothing>No values to show</Nothing>
      </div>
    );
  const colors = series.map((s, k) => toneColor(palette, s.tone) ?? (series.length === 2 && k === 0 ? "var(--muted-foreground)" : palette.accent));
  const way = betterWay(props.better);
  const diff = series.length === 2 ? changes(series, way === "none" ? undefined : way) : [];
  const overlay = props.overlay === true && form === "histogram" && series.length === 2;
  const active = hover ?? kbd;
  const stop = p && active !== null ? p.stops[Math.min(active, p.stops.length - 1)] : undefined;
  const panel = `${tabs.id}-panel`;

  const onKeyDown = (e: KeyboardEvent) => {
    if (!p) return;
    const n = p.stops.length;
    const from = kbd ?? hover;
    const next = e.key === "ArrowRight" || e.key === "ArrowDown" ? (from === null ? 0 : Math.min(n - 1, from + 1)) : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (from === null ? n - 1 : Math.max(0, from - 1)) : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : null;
    if (e.key === "Escape" && kbd !== null) {
      e.stopPropagation();
      setKbd(null);
    }
    if (next === null) return;
    e.preventDefault();
    setHover(null);
    setKbd(next);
  };
  /** The stop nearest the pointer, among those of the row it is over. */
  const onMove = (row: number | null) => (e: PointerEvent<Element>) => {
    if (!p) return;
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) * width) / (box.width || width);
    let best = -1;
    let near = Infinity;
    p.stops.forEach((s, k) => {
      if (s.point && row !== null && s.point[0] !== row) return;
      const v = s.stat && row !== null ? series[row].q[s.stat] : s.at;
      if (v === undefined) return;
      const gap = Math.abs(p.x(v) - px);
      if (gap < near) (near = gap), (best = k);
    });
    if (best >= 0) setHover(best);
  };

  const rings = p && form !== "box" ? series.some((s) => s.outliers.some((o) => o.v >= p.d.lo && o.v <= p.d.hi)) : series.some((s) => s.outliers.length);
  return (
    <div className="min-w-0">
      <Caption title={title} />
      {diff.length ? (
        <div className="mb-2.5 flex flex-wrap gap-x-5 gap-y-1">
          {diff.map((c) => (
            <ChangeLine key={c.stat} change={c} show={show} palette={palette} />
          ))}
        </div>
      ) : null}
      <div ref={ref} id={panel} role="tabpanel" aria-label={view === "table" ? "Table" : "Chart"} className="min-w-0">
        {view === "table" ? (
          <StatTable series={series} show={show} />
        ) : !p ? (
          <div className="h-40" />
        ) : (
          <div
            role="img"
            tabIndex={0}
            aria-label={`${form === "box" ? "Box plot" : form === "strip" ? "Every value" : "Histogram"} of ${series.map((s) => `${s.label}, ${statLine(s, show)}`).join("; ")}. Use the arrow keys to read it.`}
            onKeyDown={onKeyDown}
            onBlur={() => setKbd(null)}
            onPointerLeave={() => setHover(null)}
            className={cn("iris-chart relative select-none rounded-sm outline-none", FOCUS)}
          >
            {(overlay ? [null] : series.map((_, k) => k)).map((row) => (
              <div key={row ?? "both"} className={cn("min-w-0", row && "mt-2")}>
                {(row === null ? [0, 1] : [row]).map((k) => (
                  <RowHead key={k} series={series[k]} color={colors[k]} named={series.length > 1 || series[k].label !== "Values"} show={show} d={p.d} />
                ))}
                <Row plot={p} series={series} row={row} colors={colors} width={width} stop={stop} onMove={onMove(row)} />
              </div>
            ))}
            <Axis plot={p} width={width} show={show} />
            {stop ? <Readout plot={p} stop={stop} series={series} colors={colors} width={width} /> : null}
          </div>
        )}
      </div>
      <span className="sr-only" aria-live="polite">
        {kbd !== null && stop ? `${stop.title}: ${stop.lines.map((l) => (series.length > 1 ? `${series[l.series].label} ${l.text}` : l.text)).join(", ")}` : ""}
      </span>
      <div className="mt-1.5 flex items-end justify-between gap-3">
        <span className="min-w-0 text-[11.5px] leading-snug text-muted-foreground">{rings && view === "chart" ? "Rings are outliers: over 1.5 times the middle half's width away from it." : ""}</span>
        <div className="inline-flex shrink-0 rounded-md bg-muted/70 p-0.5 text-[11.5px]" role="tablist" aria-label="View" {...tabs.group}>
          {views.map((v, i) => (
            <button key={v} type="button" role="tab" aria-controls={panel} aria-selected={view === v} {...tabs.item(i)} onClick={() => setView(v)} className={cn("iris-hit rounded px-2 py-0.5 capitalize", view === v ? "bg-card text-foreground shadow-[0_0_0_1px_var(--border)]" : "text-muted-foreground hover:text-foreground")}>
              {v}
            </button>
          ))}
        </div>
      </div>
      <Problems items={model.problems} />
    </div>
  );
}

function ChangeLine({ change: c, show, palette }: { change: Change; show: (v: number) => string; palette: Palette }) {
  const color = c.verdict === "better" ? palette.tone.good : c.verdict === "worse" ? palette.tone.bad : undefined;
  return (
    <span className="inline-flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-[13px]">
      <span className="font-medium">{c.stat}</span>
      <span className="inline-flex items-baseline gap-1 font-medium" style={color ? { color } : undefined}>
        {c.to !== c.from ? <Glyph name={c.to > c.from ? "arrow-up-right" : "arrow-down-right"} size={13} className="self-center" /> : null}
        {changeWords(c)}
        {c.verdict ? <span className="sr-only">, {c.verdict}</span> : null}
      </span>
      <span className="text-[12.5px] tabular-nums text-muted-foreground">
        {show(c.from)} to {show(c.to)}
      </span>
    </span>
  );
}

function statLine(s: Series, show: (v: number) => string): string {
  return [`median ${show(s.q.median)}`, s.q.p90 !== undefined ? `p90 ${show(s.q.p90)}` : s.q.max !== undefined ? `highest ${show(s.q.max)}` : "", s.count !== null ? plural(s.count, "value") : ""].filter(Boolean).join(", ");
}

function RowHead({ series: s, color, named, show, d }: { series: Series; color: string; named: boolean; show: (v: number) => string; d: Domain }) {
  const off = [...(d.below ? s.points.filter((p) => p.v < d.lo) : []), ...(d.above ? s.points.filter((p) => p.v > d.hi) : [])];
  const far = off.length ? show(Math.abs(off[off.length - 1].v - d.hi) >= Math.abs(off[0].v - d.lo) ? off[off.length - 1].v : off[0].v) : "";
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[12px] leading-snug">
      {named ? (
        <span className="inline-flex min-w-0 items-baseline gap-1.5 text-[12.5px] font-medium">
          <span className="size-2 shrink-0 rounded-sm" style={{ background: color }} aria-hidden />
          <span className="min-w-0" style={WRAP}>
            {s.label}
          </span>
        </span>
      ) : null}
      <span className="tabular-nums text-muted-foreground">
        {statLine(s, show)}
        {off.length ? `, ${off.length} off the scale (as far as ${far})` : ""}
      </span>
    </div>
  );
}

function Row({ plot: p, series, row, colors, width, stop, onMove }: { plot: Plot; series: Series[]; row: number | null; colors: string[]; width: number; stop?: Stop; onMove: (e: PointerEvent<Element>) => void }) {
  const { form, x, d } = p;
  const shown = row === null ? [0, 1] : [row];
  const low = form === "histogram" ? (series.length === 1 || row === null ? 120 : 64) : 44;
  const levels = form === "strip" ? Math.max(...p.rows[shown[0]].map(Math.abs)) : 0;
  const dot = levels ? Math.min(DOT, (STRIP_TALL - 8) / 2 / levels) : DOT;
  const body = form === "strip" ? Math.max(low, levels * dot * 2 + 8) : low;
  const top = TAGS + (form === "histogram" ? HEAD : 0);
  const H = top + body + 6;
  const base = top + body;
  const ticks = niceTicks(d.lo, d.hi, Math.max(2, Math.floor(width / 100)));
  const peak = Math.max(...p.bins.flatMap((b) => b.counts.map((c, i) => c / (series[i].points.length || 1))), 1e-9);
  const share = (i: number, k: number) => p.bins[k].counts[i] / (series[i].points.length || 1);
  const mid = top + body / 2;
  const q = series[shown[0]].q;
  const marks: ReactNode[] = [];
  for (const i of shown) {
    const c = shown.length > 1 ? colors[i] : "var(--foreground)";
    // A thin gap in the card's color keeps a line readable over bars of its own lightness.
    marks.push(<line key={`h${i}`} x1={x(series[i].q.median)} x2={x(series[i].q.median)} y1={TAGS} y2={base} stroke="var(--card)" strokeWidth={4.5} />);
    marks.push(<line key={`m${i}`} x1={x(series[i].q.median)} x2={x(series[i].q.median)} y1={TAGS} y2={base} stroke={c} strokeWidth={1.5} />);
    if (series[i].q.p90 !== undefined && series[i].q.p90! <= d.hi) marks.push(<line key={`g${i}`} x1={x(series[i].q.p90!)} x2={x(series[i].q.p90!)} y1={TAGS} y2={base} stroke="var(--card)" strokeWidth={3.5} />, <line key={`p${i}`} x1={x(series[i].q.p90!)} x2={x(series[i].q.p90!)} y1={TAGS} y2={base} stroke={c} strokeDasharray="3 3" />);
  }
  return (
    <svg width="100%" height={H} viewBox={`0 0 ${width} ${H}`} className="block overflow-visible" aria-hidden onPointerMove={onMove} onPointerDown={onMove}>
      {ticks.map((t) => (
        <line key={t} x1={x(t)} x2={x(t)} y1={TAGS} y2={base} className="stroke-border" strokeDasharray="2 4" />
      ))}
      {form === "histogram" ? <line x1={PAD} x2={width - PAD} y1={base} y2={base} className="stroke-border" /> : null}
      {stop?.bin !== undefined ? <rect x={x(p.bins[stop.bin].lo)} y={TAGS} width={x(p.bins[stop.bin].hi) - x(p.bins[stop.bin].lo)} height={base - TAGS} className="fill-foreground/[0.04]" /> : null}
      {form === "histogram"
        ? shown
            // Overlaid, the later series is filled and the first is its outline on top.
            .slice()
            .reverse()
            .map((i) => (row === null && i === 0 ? <Outline key={i} plot={p} color={colors[0]} base={base} height={(k) => (share(0, k) / peak) * body} /> : <Bars key={i} plot={p} series={i} median={x(series[i].q.median)} base={base} color={colors[i]} height={(k) => (share(i, k) / peak) * body} active={stop?.bin} label={row !== null} />))
        : null}
      {form === "box" ? <Box s={series[shown[0]]} color={colors[shown[0]]} x={x} mid={mid} stat={stop?.stat} /> : null}
      {marks}
      {form === "strip"
        ? series[shown[0]].points.map((pt, k) => {
            const on = stop?.point?.[0] === shown[0] && stop.point[1] === k;
            const s = series[shown[0]];
            const out = pt.v < s.whiskers[0] || pt.v > s.whiskers[1];
            if (pt.v < d.lo || pt.v > d.hi) return null;
            return <circle key={k} cx={x(pt.v)} cy={mid - p.rows[shown[0]][k] * dot} r={on ? 5 : 3.5} fill={out ? "var(--card)" : colors[shown[0]]} fillOpacity={out ? 1 : 0.85} stroke={colors[shown[0]]} strokeWidth={out || on ? 1.5 : 0} />;
          })
        : null}
      {form === "histogram"
        ? shown.flatMap((i) =>
            series[i].outliers
              .filter((o) => o.v >= d.lo && o.v <= d.hi)
              .slice(-MAX_RINGS)
              .map((o, k) => <circle key={`${i}:${k}`} cx={x(o.v)} cy={base} r={2.5} fill="var(--card)" stroke={colors[i]} strokeWidth={1.25} />),
          )
        : null}
      <OffScale s={shown.map((i) => series[i])} d={d} width={width} y={form === "histogram" ? base - 8 : mid} />
      {row !== null ? <Tags median={x(q.median)} p90={q.p90 !== undefined && q.p90 <= d.hi ? x(q.p90) : null} width={width} /> : null}
    </svg>
  );
}

/** An arrow at the edge the scale stops short of. */
function OffScale({ s, d, width, y }: { s: Series[]; d: Domain; width: number; y: number }) {
  const right = d.above && s.some((x) => x.points.some((p) => p.v > d.hi));
  const left = d.below && s.some((x) => x.points.some((p) => p.v < d.lo));
  return (
    <g fill="none" stroke="var(--muted-foreground)" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
      {right ? <path d={`M${width - 6} ${y - 4}l4 4l-4 4`} /> : null}
      {left ? <path d={`M6 ${y - 4}l-4 4l4 4`} /> : null}
    </g>
  );
}

/** Names the two lines: the median to its left and p90 to its right, so they never meet; a name with no room is left out, since the row's words carry both numbers. */
function Tags({ median, p90, width }: { median: number; p90: number | null; width: number }) {
  const left = median > 50;
  const right = !left && (p90 === null ? width : p90) - median > 56;
  const after = p90 !== null && width - p90 > 30;
  const before = p90 !== null && !after && p90 - median > (left ? 34 : 86);
  return (
    <g className="fill-muted-foreground text-[11px]">
      {left || right ? (
        <text x={left ? median - 4 : median + 4} y={11} textAnchor={left ? "end" : "start"}>
          median
        </text>
      ) : null}
      {after || before ? (
        <text x={after ? p90! + 4 : p90! - 4} y={11} textAnchor={after ? "start" : "end"}>
          p90
        </text>
      ) : null}
    </g>
  );
}

function Bars({ plot: p, series, base, color, height, active, label, median }: { plot: Plot; median: number; series: number; base: number; color: string; height: (k: number) => number; active?: number; label: boolean }) {
  const top = p.bins.reduce((best, b, k) => (b.counts[series] > p.bins[best].counts[series] ? k : best), 0);
  // The tallest bar's count steps aside for the median line.
  const middle = p.x((p.bins[top].lo + p.bins[top].hi) / 2);
  const beside = Math.abs(middle - median) < 16 ? (middle < median ? -1 : 1) : 0;
  return (
    <g>
      {p.bins.map((b, k) => {
        if (!b.counts[series]) return null;
        const h = Math.max(1.5, height(k));
        const w = p.x(b.hi) - p.x(b.lo);
        return <rect key={k} x={p.x(b.lo) + 0.75} y={base - h} width={Math.max(1, w - 1.5)} height={h} rx={Math.min(3, w / 4, h / 2)} fill={color} opacity={active === undefined ? 0.75 : active === k ? 1 : 0.45} />;
      })}
      {label ? (
        <text x={beside ? median + beside * 5 : middle} y={base - height(top) - 4} textAnchor={beside ? (beside < 0 ? "end" : "start") : "middle"} className="fill-muted-foreground text-[11px] tabular-nums">
          {p.bins[top].counts[series].toLocaleString("en-US")}
        </text>
      ) : null}
    </g>
  );
}

/** A histogram's outline, for the first of two laid over each other. */
function Outline({ plot: p, color, base, height }: { plot: Plot; color: string; base: number; height: (k: number) => number }) {
  const path = p.bins.map((b, k) => `V${(base - height(k)).toFixed(1)}H${p.x(b.hi).toFixed(1)}`).join("");
  return <path d={`M${p.x(p.bins[0].lo)} ${base}${path}V${base}`} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" />;
}

function Box({ s, color, x, mid, stat }: { s: Series; color: string; x: (v: number) => number; mid: number; stat?: keyof Quantiles }) {
  const lo = x(s.q.p25 ?? s.q.median);
  const hi = x(s.q.p75 ?? s.q.median);
  const [w0, w1] = s.whiskers.map(x);
  const at = stat ? s.q[stat] : undefined;
  return (
    <g>
      <line x1={w0} x2={w1} y1={mid} y2={mid} stroke={color} strokeWidth={1.5} />
      {[w0, w1].map((w, k) => (
        <line key={k} x1={w} x2={w} y1={mid - 5} y2={mid + 5} stroke={color} strokeWidth={1.5} />
      ))}
      {hi > lo ? <rect x={lo} y={mid - 12} width={hi - lo} height={24} rx={4} fill="var(--card)" /> : null}
      {hi > lo ? <rect x={lo} y={mid - 12} width={hi - lo} height={24} rx={4} fill={color} fillOpacity={0.25} stroke={color} strokeWidth={1.5} /> : null}
      {s.outliers.slice(-MAX_RINGS).map((o, k) => (
        <circle key={k} cx={x(o.v)} cy={mid} r={3} fill="var(--card)" stroke={color} strokeWidth={1.25} />
      ))}
      {at !== undefined ? <circle cx={x(at)} cy={mid} r={4.5} fill={color} stroke="var(--card)" strokeWidth={1.5} /> : null}
    </g>
  );
}

function Axis({ plot: p, width, show }: { plot: Plot; width: number; show: (v: number) => string }) {
  const ticks = niceTicks(p.d.lo, p.d.hi, Math.max(2, Math.floor(width / 100)));
  return (
    <svg width="100%" height={16} viewBox={`0 0 ${width} 16`} className="block overflow-visible" aria-hidden>
      {ticks.map((t) => {
        const half = show(t).length * 3.2;
        const px = p.x(t);
        return (
          <text key={t} x={px - half < 0 ? 0 : px + half > width ? width : px} y={12} textAnchor={px - half < 0 ? "start" : px + half > width ? "end" : "middle"} className="fill-muted-foreground text-[11px] tabular-nums">
            {show(t)}
          </text>
        );
      })}
    </svg>
  );
}

function Readout({ plot: p, stop, series, colors, width }: { plot: Plot; stop: Stop; series: Series[]; colors: string[]; width: number }) {
  const px = p.x(stop.at);
  // Beside the stop, on the side with more room, so it never covers what it reads.
  const side = px > width / 2 ? { right: width - px + 12 } : { left: px + 12 };
  return (
    <div className="iris-readout pointer-events-none absolute z-10 rounded-lg bg-popover px-2.5 py-1.5 text-[11.5px] leading-snug ring-1 ring-border" style={{ top: 34, maxWidth: Math.max(140, width * 0.6), ...side }} aria-hidden>
      <div className="font-semibold tabular-nums">{stop.title}</div>
      {stop.lines.map((l) => (
        <div key={l.series} className="flex items-center gap-1.5 text-muted-foreground">
          {series.length > 1 ? <span className="size-2 shrink-0 rounded-sm" style={{ background: colors[l.series] }} /> : null}
          {series.length > 1 ? <span className="min-w-0 flex-1" style={WRAP}>{series[l.series].label}</span> : null}
          <span className={cn("tabular-nums", series.length > 1 && "pl-2 text-foreground")}>{l.text}</span>
        </div>
      ))}
    </div>
  );
}

function StatTable({ series, show }: { series: Series[]; show: (v: number) => string }) {
  const stats = STATS.filter((t) => series.some((s) => s.q[t.key] !== undefined));
  return (
    <div className="iris-scroll-x overflow-x-auto">
      <table className="w-full text-[13px] tabular-nums">
        <thead>
          <tr className="text-xs text-muted-foreground">
            <th className="border-b border-border pb-1 text-left font-medium">
              <span className="sr-only">Statistic</span>
            </th>
            {series.map((s, k) => (
              <th key={k} scope="col" className="border-b border-border pb-1 pl-3 text-right font-medium">
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {stats.map((t) => (
            <tr key={t.key}>
              <th scope="row" className="border-b border-border/60 py-1 text-left font-normal text-muted-foreground">
                {t.label}
              </th>
              {series.map((s, k) => (
                <td key={k} className="border-b border-border/60 py-1 pl-3 text-right">
                  {s.q[t.key] === undefined ? "" : show(s.q[t.key]!)}
                </td>
              ))}
            </tr>
          ))}
          {series.some((s) => s.count !== null) ? (
            <tr>
              <th scope="row" className="py-1 text-left font-normal text-muted-foreground">
                Values
              </th>
              {series.map((s, k) => (
                <td key={k} className="py-1 pl-3 text-right">
                  {s.count?.toLocaleString("en-US") ?? ""}
                </td>
              ))}
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}
