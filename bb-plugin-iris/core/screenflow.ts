// ScreenFlow's model: screenshots as steps, the links between them, and where each goes on a
// grid read left to right. A step links to the one after it unless it says otherwise.
import { fileLabel } from "./media";

export interface FlowStep {
  id: string;
  title: string;
  src: string | null;
  note: string | null;
}
export interface FlowLink {
  from: number;
  to: number;
  label: string | null;
  /** Leads to a step already passed, so it is written rather than drawn. */
  back: boolean;
}
export interface FlowModel {
  steps: FlowStep[];
  links: FlowLink[];
  problems: string[];
  more: number;
}

export const MAX_STEPS = 60;

type Row = Record<string, unknown>;
const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : typeof v === "number" ? String(v) : null);

export function readFlow(input: unknown): FlowModel {
  const o = input && typeof input === "object" && !Array.isArray(input) ? (input as Row) : null;
  const raw = Array.isArray(input) ? input : ([o?.steps, o?.screens, o?.shots].find(Array.isArray) as unknown[] | undefined);
  if (!raw) return { steps: [], links: [], more: 0, problems: ["needs steps: [{title, src, action?, next?}]"] };
  const rows: Row[] = raw.slice(0, MAX_STEPS).map((s) => (typeof s === "string" ? { src: s } : s && typeof s === "object" ? (s as Row) : {}));
  const steps = rows.map((s, k): FlowStep => {
    const src = text(s.src ?? s.image ?? s.path ?? s.screenshot ?? s.url, 2_000_000);
    return { id: text(s.id ?? s.key, 80) ?? `${k + 1}`, title: text(s.title ?? s.label ?? s.name ?? s.screen, 120) ?? (src ? fileLabel(src) : `Step ${k + 1}`), src, note: text(s.note ?? s.caption ?? s.detail, 300) };
  });
  const problems: string[] = [];
  const find = (ref: unknown): number => {
    const t = text(ref, 120);
    if (!t) return -1;
    const by = (f: (s: FlowStep) => boolean) => steps.findIndex(f);
    const exact = by((s) => s.id === t);
    return exact >= 0 ? exact : by((s) => s.title.toLowerCase() === t.toLowerCase());
  };
  const links: FlowLink[] = [];
  const link = (from: number, to: number, label: string | null) => {
    const same = links.find((l) => l.from === from && l.to === to);
    if (same) same.label = [same.label, label].filter(Boolean).join(", ") || null;
    else links.push({ from, to, label, back: false });
  };
  const defaults: number[] = [];
  rows.forEach((s, k) => {
    const action = text(s.action ?? s.via ?? s.tap ?? s.then, 80);
    const next = s.next === undefined ? s.to : s.next;
    if (next === undefined) return void defaults.push(k);
    if (next === null || next === false || next === "" || (next === "end" && find(next) < 0)) return;
    for (const n of Array.isArray(next) ? next : [next]) {
      const e: Row = n && typeof n === "object" ? (n as Row) : { to: n };
      const ref = e.to ?? e.id ?? e.step ?? e.title;
      const to = find(ref);
      const label = text(e.label ?? e.action ?? e.via ?? e.when, 80) ?? action;
      if (to < 0) problems.push(`step "${steps[k].title}" leads to "${text(ref, 60) ?? "nothing"}", which is not a step`);
      else if (to !== k) link(k, to, label);
    }
  });
  // The step after is the default, unless an earlier step already names it: B after "A, next: [B, C]"
  // doesn't lead on to C. A later step that goes back to it changes nothing.
  const named = new Set(links.filter((l) => l.from < l.to).map((l) => l.to));
  for (const k of defaults) if (k + 1 < steps.length && !named.has(k + 1)) link(k, k + 1, text(rows[k].action ?? rows[k].via ?? rows[k].tap ?? rows[k].then, 80));
  links.sort((a, b) => a.from - b.from);
  markBack(steps.length, links);
  return { steps, links, problems, more: Math.max(0, raw.length - MAX_STEPS) };
}

/** Links that close a loop, found by walking from the first step. */
function markBack(n: number, links: FlowLink[]) {
  const out = Array.from({ length: n }, () => [] as FlowLink[]);
  for (const l of links) out[l.from].push(l);
  const state = new Uint8Array(n);
  const visit = (k: number) => {
    state[k] = 1;
    for (const l of out[k]) {
      if (state[l.to] === 1) l.back = true;
      else if (!state[l.to]) visit(l.to);
    }
    state[k] = 2;
  };
  for (let k = 0; k < n; k++) if (!state[k]) visit(k);
}

export interface FlowCell {
  col: number;
  lane: number;
}
export interface FlowLayout {
  cells: FlowCell[];
  cols: number;
  lanes: number;
  /** For each forward link, the lane it travels in between its two steps. */
  via: Map<FlowLink, number>;
}

/** No step leads to, or comes from, more than one other: one straight journey in the order given. */
export function isLinear(m: Pick<FlowModel, "steps" | "links">): boolean {
  const forward = m.links.filter((l) => !l.back);
  return forward.length === Math.max(0, m.steps.length - 1) && forward.every((l) => l.to === l.from + 1);
}

/** Columns by the longest way to a step; each branch in a lane of its own, the first beside its parent. */
export function layoutFlow(m: Pick<FlowModel, "steps" | "links">): FlowLayout {
  const n = m.steps.length;
  const forward = m.links.filter((l) => !l.back);
  const into = Array.from({ length: n }, () => [] as FlowLink[]);
  for (const l of forward) into[l.to].push(l);
  const col = new Array<number>(n).fill(-1);
  const depth = (k: number): number => (col[k] >= 0 ? col[k] : (col[k] = into[k].reduce((d, l) => Math.max(d, depth(l.from) + 1), 0)));
  for (let k = 0; k < n; k++) depth(k);
  const cols = Math.max(0, ...col) + 1;
  const taken = new Set<string>();
  const free = (c: number, lane: number) => !taken.has(`${c}:${lane}`);
  const lane = new Array<number>(n).fill(0);
  const order = m.steps.map((_, k) => k).sort((a, b) => col[a] - col[b] || a - b);
  for (const k of order) {
    const parents = into[k].map((l) => lane[l.from]);
    let at = parents.length ? Math.min(...parents) : 0;
    while (!free(col[k], at)) at++;
    lane[k] = at;
    taken.add(`${col[k]}:${at}`);
  }
  const via = new Map<FlowLink, number>();
  for (const l of forward) {
    const [a, b] = [col[l.from], col[l.to]];
    if (b - a <= 1) {
      via.set(l, lane[l.to]);
      continue;
    }
    // Past other steps: along the target's lane or the source's when clear, else the first clear one.
    const clear = (at: number) => {
      for (let c = a + 1; c < b; c++) if (!free(c, at)) return false;
      return true;
    };
    let at = [lane[l.to], lane[l.from]].find(clear) ?? 0;
    while (!clear(at)) at++;
    for (let c = a + 1; c < b; c++) taken.add(`${c}:${at}`);
    via.set(l, at);
  }
  const lanes = Math.max(0, ...lane, ...via.values()) + 1;
  return { cells: m.steps.map((_, k) => ({ col: col[k], lane: lane[k] })), cols, lanes, via };
}
