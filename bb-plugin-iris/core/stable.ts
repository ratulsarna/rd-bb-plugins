// Keeps a prop's old value when a new evaluation produced the same data. Card expressions build
// fresh arrays and objects on every render (rows={[...]} inline, a <let> that maps a list), so
// without this every state change (a slider step, a keystroke) would hand Table, Chart and the
// other views new references and miss every useMemo they keep.

import { isActionValue, isElementValue, isFnValue, isPendingValue } from "./evaluate";

/** Nodes compared per prop before giving up and taking the new value. */
export const STABLE_BUDGET = 50_000;

// Interpreter values (functions, elements, actions, pending loads) carry a scope and must stay
// the exact value the interpreter made, so they only ever match themselves.
const interpreterValue = (v: object) => isFnValue(v) || isElementValue(v) || isActionValue(v) || isPendingValue(v);

const isPlain = (v: object): boolean => {
  const proto = Object.getPrototypeOf(v);
  return (proto === Object.prototype || proto === null) && !interpreterValue(v);
};

/**
 * prev when next holds the same data (same primitives, same keys, arrays of equal length with
 * equal items), else next. Only plain arrays and objects are compared by content; anything else
 * (interpreter values such as functions and elements, dates, maps) must be the same reference.
 * Comparing more than `budget` nodes returns next, so a huge value costs at most one bounded walk.
 */
export function stable<T>(prev: unknown, next: T, budget = STABLE_BUDGET): T {
  const left = { n: budget };
  return same(prev, next, left) ? (prev as T) : next;
}

function same(a: unknown, b: unknown, left: { n: number }): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (--left.n < 0) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let k = 0; k < a.length; k++) if (!same(a[k], b[k], left)) return false;
    return true;
  }
  if (Array.isArray(b) || !isPlain(a) || !isPlain(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.hasOwn(b, k)) return false;
    if (!same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], left)) return false;
  }
  return true;
}

/** Each prop of next that equals the same prop of prev keeps prev's reference. */
export function stableProps(prev: Record<string, unknown> | null, next: Record<string, unknown>): Record<string, unknown> {
  if (!prev) return next;
  for (const k of Object.keys(next)) {
    const v = next[k];
    if (v !== null && typeof v === "object" && Object.hasOwn(prev, k)) next[k] = stable(prev[k], v);
  }
  return next;
}
