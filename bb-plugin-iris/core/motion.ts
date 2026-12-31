// MotionCurve's model: easings and springs as one thing, a function from time to progress with a
// duration, plus the code that reproduces each in CSS, Motion and SwiftUI.

export interface Bezier {
  kind: "bezier";
  points: [number, number, number, number];
  duration: number;
}
export interface Spring {
  kind: "spring";
  stiffness: number;
  damping: number;
  mass: number;
}
export type Motion = Bezier | Spring;

export interface Curve {
  label: string;
  /** What an answer carries for this curve. */
  value: string;
  note: string | null;
  motion: Motion;
}

/** CSS's own keywords and the easing names people use, as cubic-bezier points. */
export const EASINGS: Record<string, Bezier["points"]> = {
  linear: [0, 0, 1, 1],
  ease: [0.25, 0.1, 0.25, 1],
  easein: [0.42, 0, 1, 1],
  easeout: [0, 0, 0.58, 1],
  easeinout: [0.42, 0, 0.58, 1],
  easeinsine: [0.12, 0, 0.39, 0],
  easeoutsine: [0.61, 1, 0.88, 1],
  easeinoutsine: [0.37, 0, 0.63, 1],
  easeinquad: [0.11, 0, 0.5, 0],
  easeoutquad: [0.5, 1, 0.89, 1],
  easeinoutquad: [0.45, 0, 0.55, 1],
  easeincubic: [0.32, 0, 0.67, 0],
  easeoutcubic: [0.33, 1, 0.68, 1],
  easeinoutcubic: [0.65, 0, 0.35, 1],
  easeinquart: [0.5, 0, 0.75, 0],
  easeoutquart: [0.25, 1, 0.5, 1],
  easeinoutquart: [0.76, 0, 0.24, 1],
  easeinquint: [0.64, 0, 0.78, 0],
  easeoutquint: [0.22, 1, 0.36, 1],
  easeinoutquint: [0.83, 0, 0.17, 1],
  easeinexpo: [0.7, 0, 0.84, 0],
  easeoutexpo: [0.16, 1, 0.3, 1],
  easeinoutexpo: [0.87, 0, 0.13, 1],
  easeincirc: [0.55, 0, 1, 0.45],
  easeoutcirc: [0, 0.55, 0.45, 1],
  easeinoutcirc: [0.85, 0, 0.15, 1],
  easeinback: [0.36, 0, 0.66, -0.56],
  easeoutback: [0.34, 1.56, 0.64, 1],
  easeinoutback: [0.68, -0.6, 0.32, 1.6],
};
const CSS_KEYWORDS: Record<string, string> = { linear: "linear", ease: "ease", easein: "ease-in", easeout: "ease-out", easeinout: "ease-in-out" };

export const MAX_CURVES = 8;
const DEFAULT_MS = 300;
/** A slower spring is shown for this long; one that never settles for less, so it doesn't squeeze the others. */
const MAX_SHOWN = 20_000;
const UNSETTLED = 6000;
/** Settled: within half a percent of the end, for good. */
const STILL = 0.005;

const num = (v: unknown): number | null => (typeof v === "number" ? (Number.isFinite(v) ? v : null) : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const round = (x: number, d = 2) => Number(x.toFixed(d));

/** Milliseconds from 300, "300ms" or "0.3s". A bare number under 10 is seconds, as Motion and SwiftUI write it. */
export function readMs(v: unknown): number | null {
  const m = typeof v === "string" ? /^([\d.]+)\s*(ms|s)?$/i.exec(v.trim()) : null;
  const n = m ? Number(m[1]) : num(v);
  if (n === null || !Number.isFinite(n) || n <= 0) return null;
  const ms = m?.[2]?.toLowerCase() === "s" ? n * 1000 : m?.[2] ? n : n < 10 ? n * 1000 : n;
  return clamp(Math.round(ms), 1, 20_000);
}

/** Duration in seconds and bounce (-1 to 1) as stiffness and damping, the way SwiftUI defines them. */
export function springFrom(durationMs: number, bounce: number, mass = 1): Spring {
  const w = (2 * Math.PI) / (durationMs / 1000);
  const b = clamp(bounce, -0.99, 1);
  const zeta = b >= 0 ? 1 - b : 1 / (1 + b);
  return { kind: "spring", mass, stiffness: round(mass * w * w, 1), damping: round(2 * zeta * w * mass, 2) };
}

/** The same spring as duration and bounce. */
export function perceived(s: Spring): { durationMs: number; bounce: number; zeta: number } {
  const w = Math.sqrt(s.stiffness / s.mass);
  const zeta = s.damping / (2 * Math.sqrt(s.stiffness * s.mass));
  return { durationMs: Math.round(((2 * Math.PI) / w) * 1000), bounce: round(zeta <= 1 ? 1 - zeta : 1 / zeta - 1), zeta };
}

function readBezier(v: unknown): Bezier["points"] | string | null {
  let p: (number | null)[] | null = null;
  if (Array.isArray(v)) p = v.map(num);
  else if (typeof v === "string") {
    const m = /^(?:cubic-bezier)?\s*\(?\s*([-\d.,\s]+?)\s*\)?$/i.exec(v.trim());
    if (m) p = m[1].split(/[\s,]+/).filter(Boolean).map(num);
    else {
      const key = v.toLowerCase().replace(/[^a-z]/g, "");
      if (Object.hasOwn(EASINGS, key)) return EASINGS[key];
      return `"${v.slice(0, 40)}" is not an easing: use a CSS name, cubic-bezier(x1, y1, x2, y2) or a spring`;
    }
  }
  if (!p) return null;
  if (p.length !== 4 || p.some((n) => n === null)) return "a cubic-bezier needs four numbers: x1, y1, x2, y2";
  const [x1, y1, x2, y2] = p as number[];
  if (x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) return "a cubic-bezier's x values must be between 0 and 1";
  return [x1, clamp(y1, -4, 5), x2, clamp(y2, -4, 5)];
}

function readMotion(v: unknown, outer: Record<string, unknown>): Motion | string {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  const s = { ...outer, ...(o ?? {}) };
  const spring = typeof v === "string" && /^spring/i.test(v.trim());
  const isSpring = spring || s.type === "spring" || [s.stiffness, s.damping, s.bounce, s.response, s.dampingFraction, s.dampingRatio].some((x) => x !== undefined);
  if (isSpring) {
    const mass = clamp(num(s.mass) ?? 1, 0.01, 100);
    const stiffness = num(s.stiffness);
    if (stiffness !== null || num(s.damping) !== null) {
      const k = stiffness ?? 100;
      const c = num(s.damping) ?? 10;
      if (k <= 0) return "a spring's stiffness must be above 0";
      if (c < 0) return "a spring's damping can't be negative";
      return { kind: "spring", stiffness: clamp(k, 1, 10_000), damping: clamp(c, 0, 1000), mass };
    }
    const fraction = num(s.dampingFraction ?? s.dampingRatio);
    const bounce = num(s.bounce) ?? (fraction !== null ? (fraction <= 1 ? 1 - fraction : 1 / fraction - 1) : 0);
    return springFrom(readMs(s.duration ?? s.response) ?? 500, bounce, mass);
  }
  const given = o ? (o.easing ?? o.ease ?? o.curve ?? o.bezier ?? o.points) : v;
  const points = readBezier(given ?? "ease");
  if (points === null) return "needs easing (a CSS name or cubic-bezier) or a spring";
  if (typeof points === "string") return points;
  return { kind: "bezier", points, duration: readMs(s.duration ?? s.ms) ?? DEFAULT_MS };
}

/** Curves from ["ease-out", "cubic-bezier(...)"], [{label, easing, duration}] or [{label, stiffness, damping}]. */
export function readCurves(input: unknown): { curves: Curve[]; problems: string[] } {
  const raw = Array.isArray(input) && !(input.length === 4 && input.every((x) => typeof x === "number")) ? input : input == null ? [] : [input];
  const problems: string[] = [];
  if (!raw.length) problems.push('needs curves: ["ease-out", {label: "Snappy", stiffness: 300, damping: 24}]');
  if (raw.length > MAX_CURVES) problems.push(`shows the first ${MAX_CURVES} of ${raw.length} curves`);
  const seen = new Map<string, number>();
  const curves = raw.slice(0, MAX_CURVES).flatMap((v, k): Curve[] => {
    const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    const inner = o.easing ?? o.ease ?? o.curve ?? o.bezier ?? o.points ?? o.spring;
    const motion = readMotion(inner === undefined || inner === true ? v : inner, o);
    if (typeof motion === "string") {
      problems.push(`curve ${k + 1}: ${motion}`);
      return [];
    }
    const own = [o.label, o.name, o.title].find((x) => typeof x === "string" && x.trim()) as string | undefined;
    let label = own?.trim().slice(0, 60) ?? (typeof v === "string" && !/^cubic|^spring|^[\d(]/i.test(v.trim()) ? v.trim() : motion.kind === "spring" ? "Spring" : describe(motion));
    // Two curves of one name still answer apart.
    const n = (seen.get(label) ?? 0) + 1;
    seen.set(label, n);
    if (n > 1) label = `${label} ${n}`;
    const value = typeof o.value === "string" || typeof o.value === "number" ? String(o.value) : label;
    return [{ label, value, note: typeof o.note === "string" ? o.note.slice(0, 200) : null, motion }];
  });
  return { curves, problems };
}

// ---------- the math ----------

/** The curve as progress (0 to 1, past it on overshoot) over time in ms. */
export function progressAt(m: Motion): (ms: number) => number {
  if (m.kind === "bezier") {
    const [x1, y1, x2, y2] = m.points;
    const at = (t: number, a: number, b: number) => ((1 - 3 * b + 3 * a) * t + (3 * b - 6 * a)) * t * t + 3 * a * t;
    return (ms) => {
      const x = ms / m.duration;
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      // x rises with t, so halving always lands.
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 30; i++) {
        const mid = (lo + hi) / 2;
        if (at(mid, x1, x2) < x) lo = mid;
        else hi = mid;
      }
      return at((lo + hi) / 2, y1, y2);
    };
  }
  const w = Math.sqrt(m.stiffness / m.mass);
  const zeta = m.damping / (2 * Math.sqrt(m.stiffness * m.mass));
  if (Math.abs(zeta - 1) < 1e-4) return (ms) => (ms <= 0 ? 0 : 1 - Math.exp((-w * ms) / 1000) * (1 + (w * ms) / 1000));
  if (zeta < 1) {
    const wd = w * Math.sqrt(1 - zeta * zeta);
    return (ms) => {
      const t = ms / 1000;
      return t <= 0 ? 0 : 1 - Math.exp(-zeta * w * t) * (Math.cos(wd * t) + ((zeta * w) / wd) * Math.sin(wd * t));
    };
  }
  const r = Math.sqrt(zeta * zeta - 1);
  const [a, b] = [-w * (zeta - r), -w * (zeta + r)];
  return (ms) => {
    const t = ms / 1000;
    return t <= 0 ? 0 : 1 + (b * Math.exp(a * t) - a * Math.exp(b * t)) / (a - b);
  };
}

/** Milliseconds until it stays at its end, or null for a spring without damping, which never does. */
export function settleMs(m: Motion): number | null {
  if (m.kind === "bezier") return m.duration;
  if (m.damping <= 0) return null;
  const at = progressAt(m);
  const w = Math.sqrt(m.stiffness / m.mass);
  const zeta = m.damping / (2 * Math.sqrt(m.stiffness * m.mass));
  let end = 16;
  if (zeta < 1 - 1e-4) {
    // The swings stay inside an envelope that shrinks at a steady rate.
    end = (Math.log(1 / (STILL * Math.sqrt(1 - zeta * zeta))) / (zeta * w)) * 1000;
  } else {
    // No swing: the distance only shrinks, so halving finds where it gets small enough.
    while (1 - at(end) > STILL) end *= 2;
    for (let lo = end / 2; end - lo > 4; ) {
      const mid = (lo + end) / 2;
      if (1 - at(mid) > STILL) lo = mid;
      else end = mid;
    }
  }
  let t = Math.ceil(end / 4) * 4;
  while (t > 16 && Math.abs(at(t - 4) - 1) <= STILL) t -= 4;
  return Math.max(16, t);
}

/** How long it is drawn and played for: until it settles, or as much of that as anyone will watch. */
export const lengthOf = (m: Motion): number => (m.kind === "bezier" ? m.duration : Math.min(settleMs(m) ?? UNSETTLED, MAX_SHOWN));

export const settles = (m: Motion): boolean => settleMs(m) !== null;

/** Swings back and forth within a time, to draw enough points for each. */
export function swings(m: Motion, ms: number): number {
  if (m.kind === "bezier") return 0;
  const zeta = m.damping / (2 * Math.sqrt(m.stiffness * m.mass));
  return zeta >= 1 ? 0 : (Math.sqrt((m.stiffness / m.mass) * (1 - zeta * zeta)) * ms) / 1000 / (2 * Math.PI);
}

/** The lowest and highest progress reached, so an overshoot has room. */
export function reach(m: Motion): [number, number] {
  if (m.kind === "spring") {
    // The first swing is the widest.
    const zeta = m.damping / (2 * Math.sqrt(m.stiffness * m.mass));
    return [0, zeta < 1 ? 1 + Math.exp((-Math.PI * zeta) / Math.sqrt(1 - zeta * zeta)) : 1];
  }
  const at = progressAt(m);
  const len = lengthOf(m);
  let lo = 0;
  let hi = 1;
  for (let k = 0; k <= 240; k++) {
    const p = at((len * k) / 240);
    lo = Math.min(lo, p);
    hi = Math.max(hi, p);
  }
  return [lo, hi];
}

// ---------- in words and in code ----------

const key = (p: Bezier["points"]): string | null => Object.keys(CSS_KEYWORDS).find((k) => EASINGS[k].every((x, i) => x === p[i])) ?? null;

export function describe(m: Motion): string {
  if (m.kind === "bezier") {
    const k = key(m.points);
    return k ? CSS_KEYWORDS[k] : `cubic-bezier(${m.points.join(", ")})`;
  }
  return `stiffness ${round(m.stiffness, 1)}, damping ${round(m.damping)}${m.mass !== 1 ? `, mass ${round(m.mass)}` : ""}`;
}

export const CODE_KINDS = ["CSS", "Motion", "SwiftUI"] as const;
export type CodeKind = (typeof CODE_KINDS)[number];

const seconds = (ms: number) => round(ms / 1000, 3);
/** Swift reads 1 as an Int; a duration wants 1.0. */
const swift = (x: number) => (Number.isInteger(x) ? `${x}.0` : `${x}`);

export function codeFor(m: Motion, kind: CodeKind): string {
  // Numbers go out as they came in: a rounded curve is another curve.
  if (m.kind === "bezier") {
    const p = m.points;
    if (kind === "CSS") return `transition: transform ${m.duration}ms ${describe(m)};`;
    if (kind === "Motion") return `transition={{ duration: ${seconds(m.duration)}, ease: [${p.join(", ")}] }}`;
    return `.animation(.timingCurve(${p.join(", ")}, duration: ${swift(seconds(m.duration))}), value: value)`;
  }
  if (kind === "Motion") return `transition={{ type: "spring", stiffness: ${m.stiffness}, damping: ${m.damping}, mass: ${m.mass} }}`;
  if (kind === "SwiftUI") return `.animation(.interpolatingSpring(mass: ${swift(m.mass)}, stiffness: ${swift(m.stiffness)}, damping: ${swift(m.damping)}), value: value)`;
  return springCss(m);
}

/** How far a traced spring may stray, best first. Past the first, the code says so. */
const STRAY = [0.01, 0.02, 0.04, 0.08];
const MAX_STOPS = 120;

/** CSS has no spring: linear() traces the same curve, closely where it swings. */
function springCss(m: Spring): string {
  const len = settleMs(m);
  const cant = (why: string) => `/* CSS can't follow this spring: ${why}. Use the Motion or SwiftUI code. */`;
  if (len === null) return cant("it never settles");
  if (len > MAX_SHOWN) return cant(`it moves for ${Math.round(len / 1000)} s`);
  const at = progressAt(m);
  // Few, even points need no positions, and carry a calm spring.
  for (let n = 12; n <= 40; n += 4) {
    const y = Array.from({ length: n + 1 }, (_, k) => (k === n ? 1 : at((len * k) / n)));
    const close = Array.from({ length: n * 8 }, (_, i) => i / 8).every((x) => Math.abs(at((len * x) / n) - (y[Math.floor(x)] + (y[Math.floor(x) + 1] - y[Math.floor(x)]) * (x % 1))) <= STRAY[0]);
    if (close) return `transition: transform ${len}ms linear(${y.map((v) => round(v, 3)).join(", ")});`;
  }
  const n = clamp(Math.ceil(swings(m, len) * 64), 400, 8000);
  const y = Array.from({ length: n + 1 }, (_, k) => (k === n ? 1 : at((len * k) / n)));
  for (const stray of STRAY) {
    const stops = trace(y, stray);
    if (stops.length > MAX_STOPS) continue;
    const list = stops.map((k) => (k === 0 ? "0" : k === n ? "1" : `${round(y[k], 3)} ${round((100 * k) / n, 3)}%`));
    return `${stray > STRAY[0] ? `/* An approximation, within ${stray * 100}% of the spring. */\n` : ""}transition: transform ${len}ms linear(${list.join(", ")});`;
  }
  return cant("it swings too often");
}

/** The fewest points, from each as far as a straight line stays within reach of all it passes. */
function trace(y: number[], stray: number): number[] {
  const out = [0];
  for (let i = 0; i < y.length - 1; ) {
    let [lo, hi, best] = [-Infinity, Infinity, i + 1];
    for (let j = i + 1; j < y.length && lo <= hi; j++) {
      const slope = (y[j] - y[i]) / (j - i);
      if (slope >= lo && slope <= hi) best = j;
      lo = Math.max(lo, slope - stray / (j - i));
      hi = Math.min(hi, slope + stray / (j - i));
    }
    out.push((i = best));
  }
  return out;
}

/** What a bound state holds for the picked curve: everything needed to write it down. */
export function answerFor(c: Curve): Record<string, unknown> {
  const m = c.motion;
  return m.kind === "bezier"
    ? { value: c.value, type: "easing", easing: `cubic-bezier(${m.points.join(", ")})`, duration: m.duration }
    : { value: c.value, type: "spring", stiffness: m.stiffness, damping: m.damping, mass: m.mass };
}

/** The motion a saved answer holds, when it is one this module wrote. */
export function motionFrom(v: unknown): Motion | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (o.type !== "spring" && o.type !== "easing") return null;
  const m = readMotion(o, {});
  return typeof m === "string" ? null : m;
}
