// Distribution: how a set of values spreads. Reads raw values, several named series, rows with a
// value and a group field, benchmark output with its samples, or quantiles alone. Few values are
// drawn as points, many as a histogram, and quantiles as a box; nothing is smoothed, so the drawing
// never shows a value nobody measured. The views in chunks/proof/ only draw this.

import { type Obj, field, isObj, textOf } from "./proof";

export interface Point {
  v: number;
  label?: string;
}

export interface Quantiles {
  min?: number;
  p25?: number;
  median: number;
  p75?: number;
  p90?: number;
  p95?: number;
  p99?: number;
  max?: number;
}

export interface Series {
  label: string;
  tone?: unknown;
  /** Sorted by value; empty when only quantiles were given. */
  points: Point[];
  /** How many values, when known. */
  count: number | null;
  q: Quantiles;
  /** The farthest values within 1.5 interquartile ranges of the box; min and max for quantiles alone. */
  whiskers: [number, number];
  /** Values beyond the whiskers. */
  outliers: Point[];
}

export type Form = "strip" | "histogram" | "box";

export interface DistributionModel {
  series: Series[];
  /** The format the data implies (a benchmark's times), when the card sets none. */
  format?: "ms";
  problems: string[];
}

/** At most this many values draw as single points. */
export const STRIP_MAX = 40;
/** A p90 needs this many values to be more than a guess at the top one or two. */
export const P90_MIN = 10;
export const MAX_SERIES = 8;

/** The value at a share of sorted values, between neighbors in proportion (as spreadsheets do). */
export function quantile(sorted: readonly Point[], share: number): number {
  const at = (sorted.length - 1) * share;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return sorted[lo].v + (sorted[hi].v - sorted[lo].v) * (at - lo);
}

const number = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

const VALUES = ["values", "samples", "times", "data", "points"];
const QUANTILES: Record<keyof Quantiles, string[]> = {
  min: ["min", "p0", "minimum", "low"],
  p25: ["p25", "q1", "lower"],
  median: ["median", "p50", "q2", "med"],
  p75: ["p75", "q3", "upper"],
  p90: ["p90"],
  p95: ["p95"],
  p99: ["p99"],
  max: ["max", "p100", "maximum", "high"],
};

function readPoints(list: unknown[], label: string, problems: string[], scale = 1): Point[] {
  const out: Point[] = [];
  let bad = 0;
  for (const x of list) {
    const o = isObj(x) ? x : null;
    const v = number(o ? field(o, "value", "v", "y", "ms", "x") : x);
    if (v === null) {
      if (x != null) bad++;
      continue;
    }
    const name = o ? textOf(field(o, "label", "name", "title", "id")) : undefined;
    out.push(name ? { v: v * scale, label: name } : { v: v * scale });
  }
  if (bad) problems.push(`${label}: ${bad} of ${list.length} values ${bad === 1 ? "isn't a number" : "aren't numbers"}`);
  return out.sort((a, b) => a.v - b.v);
}

function fromPoints(label: string, points: Point[], tone?: unknown): Series {
  const n = points.length;
  const p25 = quantile(points, 0.25);
  const p75 = quantile(points, 0.75);
  const reach = 1.5 * (p75 - p25);
  // Under five values a box says nothing about what is far out.
  const inside = n < 5 || reach === 0 ? points : points.filter((p) => p.v >= p25 - reach && p.v <= p75 + reach);
  const whiskers: [number, number] = [inside[0].v, inside[inside.length - 1].v];
  return {
    label,
    ...(tone !== undefined ? { tone } : {}),
    points,
    count: n,
    q: { min: points[0].v, p25, median: quantile(points, 0.5), p75, ...(n >= P90_MIN ? { p90: quantile(points, 0.9) } : {}), ...(n >= 100 ? { p99: quantile(points, 0.99) } : {}), max: points[n - 1].v },
    whiskers,
    outliers: points.filter((p) => p.v < whiskers[0] || p.v > whiskers[1]),
  };
}

function fromQuantiles(label: string, o: Obj, problems: string[], tone?: unknown): Series | null {
  const read = Object.fromEntries((Object.keys(QUANTILES) as (keyof Quantiles)[]).flatMap((k) => ((n) => (n === null ? [] : [[k, n]]))(number(field(o, ...QUANTILES[k]))))) as Partial<Quantiles>;
  if (read.median === undefined) return null;
  const order = (Object.keys(QUANTILES) as (keyof Quantiles)[]).filter((k) => read[k] !== undefined);
  for (let k = 1; k < order.length; k++) if (read[order[k]]! < read[order[k - 1]]!) problems.push(`${label}: ${order[k]} is below ${order[k - 1]}`);
  const all = order.map((k) => read[k]!);
  return { label, ...(tone !== undefined ? { tone } : {}), points: [], count: number(field(o, "count", "n", "runs")), q: read as Quantiles, whiskers: [Math.min(...all), Math.max(...all)], outliers: [] };
}

export interface DistributionInput {
  values?: unknown;
  series?: unknown;
  /** For rows: the field with the number, and the field that names the series. */
  value?: string;
  by?: string;
}

const isList = (v: unknown): v is unknown[] => Array.isArray(v);

/** [label, what it holds] per series, from any of the shapes. */
function entries(input: DistributionInput, problems: string[]): { label: string; raw: unknown; tone?: unknown; scale?: number }[] {
  let s = input.series;
  if (input.values !== undefined) return [{ label: "Values", raw: input.values }];
  if (s == null) return [];
  if (isObj(s)) {
    // hyperfine --export-json: seconds per run.
    if (isList(s.results) && s.results.every((r) => isObj(r) && isList(r.times))) return (s.results as Obj[]).map((r, k) => ({ label: textOf(field(r, "command", "name")) ?? `Command ${k + 1}`, raw: r.times, scale: 1000 }));
    const list = ["series", "results", "rows"].map((k) => (s as Obj)[k]).find(isList);
    if (list) s = list;
    else if (VALUES.some((k) => isList((s as Obj)[k])) || field(s as Obj, ...QUANTILES.median) !== undefined) s = [s];
    else return Object.entries(s as Obj).map(([label, raw]) => ({ label, raw }));
  }
  if (!isList(s)) {
    problems.push("series takes a list of {label, values}, {label: values}, or rows with value and by");
    return [];
  }
  if (s.length && s.every((x) => number(x) !== null)) return [{ label: "Values", raw: s }];
  if (input.value || input.by) {
    const groups = new Map<string, unknown[]>();
    const first = s.find(isObj);
    const key = input.value ?? (first ? Object.keys(first).find((k) => k !== input.by && number(first[k]) !== null) : undefined);
    if (!key || !first || !(key in first)) {
      problems.push(`the rows have no field "${key ?? ""}" with numbers${first ? ` (they have ${Object.keys(first).join(", ")})` : ""}`);
      return [];
    }
    for (const r of s) {
      if (!isObj(r)) continue;
      const g = input.by ? (textOf(r[input.by]) ?? "Other") : key;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g)!.push(r[key]);
    }
    return [...groups].map(([label, raw]) => ({ label, raw }));
  }
  // {value, label} rows are one series; lists of lists are unnamed ones.
  if (s.length && s.every((x) => isObj(x) && number(field(x, "value", "v")) !== null)) return [{ label: "Values", raw: s }];
  return s.map((x, k) => {
    if (isList(x)) return { label: `Series ${k + 1}`, raw: x };
    const o = isObj(x) ? x : {};
    const key = VALUES.find((f) => isList(o[f]));
    const q = isObj(o.quantiles) ? { ...o, ...o.quantiles } : o;
    return { label: textOf(field(o, "label", "name", "title", "key")) ?? `Series ${k + 1}`, raw: key ? o[key] : q, tone: o.tone };
  });
}

export function distribution(input: DistributionInput): DistributionModel {
  const problems: string[] = [];
  const list = entries(input, problems);
  const series: Series[] = [];
  let ms = false;
  for (const e of list) {
    if (isList(e.raw)) {
      const points = readPoints(e.raw, e.label, problems, e.scale);
      if (points.length) series.push(fromPoints(e.label, points, e.tone));
      else problems.push(`${e.label} has no numbers`);
      if (e.scale) ms = true;
    } else {
      const s = isObj(e.raw) ? fromQuantiles(e.label, e.raw, problems, e.tone) : null;
      if (s) series.push(s);
      else problems.push(`${e.label} needs values, or quantiles with at least a median`);
    }
  }
  if (series.length > MAX_SERIES) problems.push(`shows the first ${MAX_SERIES} of ${series.length} series`);
  return { series: series.slice(0, MAX_SERIES), ...(ms ? { format: "ms" as const } : {}), problems };
}

/** Points while they can all be told apart, a histogram for more, a box when there are only quantiles or many series. */
export function pickForm(series: Series[], asked?: string): Form {
  const raw = series.every((s) => s.points.length > 0);
  if (!raw) return "box";
  if (asked === "strip" || asked === "histogram" || asked === "box") return asked;
  if (Math.max(...series.map((s) => s.points.length)) <= STRIP_MAX) return "strip";
  return series.length > 4 ? "box" : "histogram";
}

const nice = (raw: number) => {
  const mag = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw * (1 - 1e-9)) ?? raw) || 1;
};

export function niceTicks(lo: number, hi: number, count: number): number[] {
  if (!(hi > lo)) return [lo];
  const step = nice((hi - lo) / Math.max(1, count));
  const out: number[] = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

export interface Domain {
  lo: number;
  hi: number;
  /** The scale stops short of the farthest values so the rest stays readable; they are counted, not drawn to scale. */
  below: boolean;
  above: boolean;
}

/** The value range drawn. A few extreme values don't get to squash everything else into one bar. */
export function domain(series: Series[]): Domain {
  const min = Math.min(...series.map((s) => s.q.min ?? s.whiskers[0]));
  const max = Math.max(...series.map((s) => s.q.max ?? s.whiskers[1]));
  const inLo = Math.min(...series.map((s) => s.whiskers[0]));
  const inHi = Math.max(...series.map((s) => Math.max(s.whiskers[1], s.q.p90 ?? -Infinity)));
  const span = inHi - inLo;
  const above = span > 0 && max - inHi > span * 1.5;
  const below = span > 0 && inLo - min > span * 1.5;
  let lo = below ? inLo : min;
  let hi = above ? inHi : max;
  if (hi === lo) {
    const pad = Math.abs(lo) * 0.1 || 1;
    lo -= pad;
    hi += pad;
  }
  return { lo, hi, above, below };
}

export interface Bin {
  lo: number;
  hi: number;
  /** One per series. */
  counts: number[];
}

/** Shared bins on round edges, half as wide as the spread of the data asks for (Freedman and Diaconis), so two humps stay two, never thinner than maxBins allows. */
export function bins(series: Series[], d: Domain, maxBins: number): Bin[] {
  const span = d.hi - d.lo;
  const widths = series.filter((s) => s.points.length > 1).map((s) => (2 * ((s.q.p75 ?? 0) - (s.q.p25 ?? 0))) / Math.cbrt(s.points.length)).filter((w) => w > 0);
  const whole = series.every((s) => s.points.every((p) => Number.isInteger(p.v)));
  const limit = Math.max(4, Math.min(40, maxBins));
  // A handful of whole numbers (ratings, retries) get a bin each.
  let step = whole && span < Math.min(limit, 20) ? 1 : Math.max(nice(span / limit), nice((widths.length ? Math.min(...widths) : span / 10) / 2), whole ? 1 : 0);
  // Whole numbers never land in bins that hold different numbers of whole numbers.
  if (whole && !Number.isInteger(step)) step = Math.ceil(step);
  const from = Math.floor(d.lo / step + 1e-9);
  const n = Math.max(1, Math.ceil(d.hi / step - from - 1e-9) + (Math.abs(d.hi / step - Math.round(d.hi / step)) < 1e-9 && !d.above ? 1 : 0));
  const clean = (v: number) => Number(v.toPrecision(12));
  const out: Bin[] = Array.from({ length: n }, (_, k) => ({ lo: clean((from + k) * step), hi: clean((from + k + 1) * step), counts: series.map(() => 0) }));
  series.forEach((s, i) => {
    for (const p of s.points) {
      const k = Math.floor(p.v / step + 1e-9) - from;
      if (k >= 0 && k < n) out[k].counts[i]++;
    }
  });
  return out;
}

export interface Change {
  label: string;
  stat: "Median" | "p90";
  from: number;
  to: number;
  /** (to - from) / from, or null when from is 0. */
  ratio: number | null;
  verdict: "better" | "worse" | null;
}

/** How each later series differs from the first in median and p90. */
export function changes(series: Series[], better?: "up" | "down"): Change[] {
  const [base, ...rest] = series;
  if (!base) return [];
  return rest.flatMap((s) =>
    (["median", "p90"] as const).flatMap((k): Change[] => {
      const from = base.q[k];
      const to = s.q[k];
      if (from === undefined || to === undefined) return [];
      return [{ label: s.label, stat: k === "median" ? "Median" : "p90", from, to, ratio: from ? (to - from) / Math.abs(from) : null, verdict: !better || to === from ? null : to > from === (better === "up") ? "better" : "worse" }];
    }),
  );
}

/** "38% lower", "2.4 times higher", "the same". */
export function changeWords(c: Pick<Change, "from" | "to" | "ratio">): string {
  if (c.to === c.from) return "the same";
  const way = c.to > c.from ? "higher" : "lower";
  if (c.ratio === null || c.from < 0 !== c.to < 0) return way;
  const size = Math.abs(c.ratio);
  if (size > 1 && c.to > c.from) return `${Number((c.to / c.from).toPrecision(2))} times as high`;
  if (size < 0.005) return "about the same";
  return `${size < 0.095 ? Number((size * 100).toFixed(1)) : Math.round(size * 100)}% ${way}`;
}

/**
 * Rows for points that would overlap: each takes the row nearest the middle where it touches no
 * neighbor. Offsets are in rows (0, 1, -1, 2...); past maxRows points share the last row.
 */
export function stackPoints(xs: number[], gap: number, maxRows: number): number[] {
  const last = new Map<number, number>();
  const order = Array.from({ length: maxRows }, (_, k) => (k % 2 ? (k + 1) / 2 : -k / 2));
  return xs.map((x) => {
    const row = order.find((r) => x - (last.get(r) ?? -Infinity) >= gap) ?? order[order.length - 1];
    last.set(row, x);
    return row + 0;
  });
}
