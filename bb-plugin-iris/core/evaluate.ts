// A tree-walking interpreter for Iris expressions. It never calls eval or
// Function, never exposes globals, and reads only plain data: own properties of
// plain objects and arrays, and a fixed list of array, string and number
// methods. Every evaluation runs under a step budget.

import type { ElementNode, Expr, Param, SpreadExpr, Stmt } from "./ast";
import { didYouMean } from "./text";

export const STEP_BUDGET = 250_000;
/** The longest string one operation may build (repeat, padStart, replaceAll, join, concat, +, a template, text of a value). */
export const MAX_STRING = 1 << 20;
/** The longest list one method call may build (concat, flat, flatMap). */
export const MAX_LIST = 100_000;

export class IrisError extends Error {
  constructor(
    message: string,
    readonly start?: number,
    readonly end?: number,
  ) {
    super(message);
  }
}

/** A JSX element captured with the scope it was written in. */
export interface ElementValue {
  $iris: "element";
  node: ElementNode;
  scope: Scope;
}

export interface FnValue {
  $iris: "fn";
  params: Param[];
  body: Expr | Stmt[];
  scope: Scope;
}

export type ActionKind = "send" | "insert" | "copy" | "openUrl" | "openFile" | "set" | "toggle" | "submit" | "explain";

/** What an action builtin returns. Handlers run it; it never runs while rendering. */
export interface ActionValue {
  $iris: "action";
  kind: ActionKind;
  args: unknown[];
}

/** A value whose data is still loading (load()). Components show a placeholder. */
export interface PendingValue {
  $iris: "pending";
  path: string;
}

// Values the interpreter itself made. The $iris tag alone proves nothing: loaded JSON, a plugin
// feed or restored state can carry the same field, and data must never become a component,
// a function or a click action. Membership here can't be forged from data. The set is shared
// through the realm's symbol registry because the main bundle and each lazy chunk carry their
// own copy of this module, and a value made in one must pass the checks in another. Only
// trusted code runs in this realm (card expressions have no globals; apps run in sandboxed frames).
const MINTED_KEY = Symbol.for("bb-plugin-iris.minted");
const realm = globalThis as unknown as Record<symbol, WeakSet<object> | undefined>;
const MINTED: WeakSet<object> = (realm[MINTED_KEY] ??= new WeakSet<object>());

/** Marks a value as made by the interpreter (an element, function, action or pending load). */
export function mint<T extends ElementValue | FnValue | ActionValue | PendingValue>(v: T): T {
  MINTED.add(v);
  return v;
}

const minted = (v: unknown, tag: string): boolean => typeof v === "object" && v !== null && MINTED.has(v) && (v as { $iris?: unknown }).$iris === tag;

export const isElementValue = (v: unknown): v is ElementValue => minted(v, "element");
export const isFnValue = (v: unknown): v is FnValue => minted(v, "fn");
export const isActionValue = (v: unknown): v is ActionValue => minted(v, "action");
export const isPendingValue = (v: unknown): v is PendingValue => minted(v, "pending");

/** Everything the interpreter needs from the card it runs in. */
export interface Host {
  /** State declared with <state>. */
  hasState(name: string): boolean;
  getState(name: string): unknown;
  setState(name: string, value: unknown): void;
  /** Values declared with <let>, computed on demand. */
  hasLet(name: string): boolean;
  getLet(name: string): unknown;
  /** Data from a file: the parsed value, a PendingValue while loading, or a thrown IrisError. */
  load(path: string, options?: { raw?: boolean; tail?: boolean; fallback?: unknown }): unknown;
  /** Seconds-resolution clock for live cards. */
  now(): number;
}

export class Scope {
  readonly vars = new Map<string, unknown>();
  constructor(readonly parent: Scope | null) {}
  lookup(name: string): { found: boolean; value: unknown; scope: Scope | null } {
    for (let s: Scope | null = this; s; s = s.parent) {
      if (s.vars.has(name)) return { found: true, value: s.vars.get(name), scope: s };
    }
    return { found: false, value: undefined, scope: null };
  }
  names(): string[] {
    const out = new Set<string>();
    for (let s: Scope | null = this; s; s = s.parent) for (const k of s.vars.keys()) out.add(k);
    return [...out];
  }
}

/**
 * Native functions the interpreter may call: Iris's own builtins and the method
 * wrappers it creates. Anything else (a host constructor reached by accident)
 * is refused, so one missed guard can't become code execution.
 */
const SAFE_NATIVE = new WeakSet<object>();
export function markSafe<T extends (...a: never[]) => unknown>(fn: T): T {
  SAFE_NATIVE.add(fn);
  return fn;
}

/** A data read for helpers like sum(list, "key"): own fields of plain objects and arrays only. */
export function readField(obj: unknown, key: unknown): unknown {
  const k = String(key);
  if (BLOCKED.has(k)) return undefined;
  if (Array.isArray(obj)) return k === "length" ? obj.length : /^\d+$/.test(k) ? obj[Number(k)] : undefined;
  if (typeof obj === "string") return k === "length" ? obj.length : undefined;
  if (!obj || typeof obj !== "object") return undefined;
  const proto = Object.getPrototypeOf(obj);
  if (proto !== Object.prototype && proto !== null) return undefined;
  return Object.hasOwn(obj, k) ? (obj as Record<string, unknown>)[k] : undefined;
}

const BLOCKED = new Set(["__proto__", "prototype", "constructor", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__"]);

class ReturnSignal {
  constructor(readonly value: unknown) {}
}

export class Interpreter {
  steps = 0;
  /** Actions produced by expression statements while a handler runs. */
  collected: ActionValue[] | null = null;

  constructor(
    readonly host: Host,
    readonly globals: Scope,
    readonly budget = STEP_BUDGET,
  ) {}

  tick(e?: { start: number; end: number }) {
    if (++this.steps > this.budget) {
      throw new IrisError(`This card does too much work (over ${this.budget.toLocaleString("en-US")} steps). Use less data or simpler loops.`, e?.start, e?.end);
    }
  }

  /** Charges n steps at once, for native work done on the card's behalf. */
  charge(n: number, e?: { start: number; end: number }) {
    this.steps += Math.max(0, Math.ceil(n) - 1);
    this.tick(e);
  }

  /** A native pass over n items: copying is cheap, so 64 items cost a step. */
  chargeItems(n: number) {
    this.charge(1 + n / 64);
  }

  /** A native sort of n items: about n log n native comparisons, 64 to a step (so 50,000 rows sort well inside the budget). */
  chargeSort(n: number) {
    this.charge(1 + (n * Math.log2(n + 1)) / 64);
  }

  /** Runs a handler value (function, action, or list of actions) and returns the actions it produced. */
  runHandler(handler: unknown, args: unknown[] = []): ActionValue[] {
    const out: ActionValue[] = [];
    const take = (v: unknown) => {
      if (isActionValue(v)) out.push(v);
      else if (Array.isArray(v)) v.forEach(take);
    };
    if (isFnValue(handler)) {
      const prev = this.collected;
      this.collected = out;
      try {
        take(this.call(handler, args));
      } finally {
        this.collected = prev;
      }
    } else take(handler);
    return out;
  }

  eval(e: Expr, scope: Scope): unknown {
    this.tick(e);
    switch (e.t) {
      case "lit":
        return e.v;
      case "id":
        return this.ident(e.name, scope, e);
      case "arr": {
        const out: unknown[] = [];
        for (const item of e.items) {
          if (item.t === "spread") {
            const v = this.eval(item.arg, scope);
            if (v == null) continue;
            if (!Array.isArray(v)) throw new IrisError("Only a list can be spread into a list", item.start, item.end);
            if (out.length + v.length > MAX_LIST) throw new IrisError(`This list would have over ${MAX_LIST.toLocaleString("en-US")} items`, item.start, item.end);
            this.chargeItems(v.length);
            for (const x of v) out.push(x);
          } else out.push(this.eval(item, scope));
        }
        return out;
      }
      case "obj": {
        const out: Record<string, unknown> = {};
        for (const p of e.props) {
          if (p.kind === "spread") {
            const v = this.eval(p.arg, scope);
            if (v != null && typeof v === "object") Object.assign(out, plainCopy(v));
            continue;
          }
          const key = p.computed ? nativeText(this.eval(p.key as Expr, scope), this) : (p.key as string);
          if (BLOCKED.has(key)) throw new IrisError(`"${key}" can't be used as a key`, e.start, e.end);
          out[key] = this.eval(p.value, scope);
        }
        return out;
      }
      case "tpl": {
        let out = e.quasis[0];
        for (let k = 0; k < e.exprs.length; k++) {
          const part = toText(this.eval(e.exprs[k], scope));
          if (out.length + part.length + e.quasis[k + 1].length > MAX_STRING) throw tooLongText("This template string", e);
          out += part + e.quasis[k + 1];
        }
        return out;
      }
      case "un": {
        const v = this.eval(e.arg, scope);
        switch (e.op) {
          case "!":
            return !v;
          case "-":
            return -toNum(v);
          case "+":
            return toNum(v);
          case "typeof":
            return isFnValue(v) ? "function" : Array.isArray(v) ? "array" : v === null ? "null" : typeof v;
        }
        return undefined;
      }
      case "bin":
        return binary(e.op, this.eval(e.l, scope), this.eval(e.r, scope));
      case "log": {
        const l = this.eval(e.l, scope);
        if (e.op === "&&") return l ? this.eval(e.r, scope) : l;
        if (e.op === "||") return l ? l : this.eval(e.r, scope);
        return l ?? this.eval(e.r, scope);
      }
      case "cond":
        return this.eval(e.test, scope) ? this.eval(e.then, scope) : this.eval(e.else, scope);
      case "mem": {
        const obj = this.eval(e.obj, scope);
        if (obj == null) {
          if (e.optional) return undefined;
          throw new IrisError(`Can't read ${describeProp(e, this, scope)} of ${obj === null ? "null" : "undefined"} (${exprName(e.obj)} is ${obj === null ? "null" : "undefined"})`, e.start, e.end);
        }
        const key = e.computed ? this.eval(e.prop, scope) : (e.prop as { v: string }).v;
        return getMember(obj, key, e, this);
      }
      case "call":
        return this.callExpr(e, scope);
      case "arrow":
        return mint({ $iris: "fn", params: e.params, body: e.body, scope } satisfies FnValue);
      case "assign":
        return this.assign(e, scope);
      case "update": {
        const before = toNum(this.eval(e.target, scope));
        const after = e.op === "++" ? before + 1 : before - 1;
        this.store(e.target, after, scope);
        return e.prefix ? after : before;
      }
      case "jsx":
        return mint({ $iris: "element", node: e.el, scope } satisfies ElementValue);
      case "seq": {
        let last: unknown;
        for (const x of e.list) last = this.eval(x, scope);
        return last;
      }
    }
  }

  ident(name: string, scope: Scope, e: { start: number; end: number }): unknown {
    const local = scope.lookup(name);
    if (local.found) return local.value;
    if (this.host.hasState(name)) return this.host.getState(name);
    if (this.host.hasLet(name)) return this.host.getLet(name);
    const g = this.globals.lookup(name);
    if (g.found) return g.value;
    const hint = didYouMean(name, [...scope.names(), ...this.globals.names()]);
    throw new IrisError(`${name} is not defined${hint ? `. Did you mean ${hint}?` : ". Declare it with <state> or <let>."}`, e.start, e.end);
  }

  assign(e: Extract<Expr, { t: "assign" }>, scope: Scope): unknown {
    let value: unknown;
    if (e.op === "=") value = this.eval(e.value, scope);
    else {
      const current = this.eval(e.target, scope);
      if (e.op === "??=") value = current ?? this.eval(e.value, scope);
      else if (e.op === "||=") value = current || this.eval(e.value, scope);
      else if (e.op === "&&=") value = current && this.eval(e.value, scope);
      else value = binary(e.op.slice(0, -1), current, this.eval(e.value, scope));
    }
    this.store(e.target, value, scope);
    return value;
  }

  /** Writes to a state name, a local const, or a field inside a state value (copy on write). */
  store(target: Expr, value: unknown, scope: Scope) {
    const path: unknown[] = [];
    let root: Expr = target;
    while (root.t === "mem") {
      path.unshift(root.computed ? this.eval(root.prop, scope) : (root.prop as { v: string }).v);
      root = root.obj;
    }
    if (root.t !== "id") throw new IrisError("Only a state name or one of its fields can be assigned", target.start, target.end);
    const name = root.name;
    const local = scope.lookup(name);
    if (local.found && local.scope && local.scope !== this.globals) {
      if (path.length === 0) {
        local.scope.vars.set(name, value);
        return;
      }
      local.scope.vars.set(name, setPath(local.value, path, value, target, this));
      return;
    }
    if (!this.host.hasState(name)) {
      throw new IrisError(`${name} is not state, so it can't change. Declare it with <state ${name}={...} />.`, target.start, target.end);
    }
    this.host.setState(name, path.length === 0 ? value : setPath(this.host.getState(name), path, value, target, this));
  }

  callExpr(e: Extract<Expr, { t: "call" }>, scope: Scope): unknown {
    let callee: unknown;
    let self: unknown;
    if (e.callee.t === "mem") {
      self = this.eval(e.callee.obj, scope);
      if (self == null) {
        if (e.callee.optional || e.optional) return undefined;
        throw new IrisError(`Can't call ${exprName(e.callee)} on ${self === null ? "null" : "undefined"}`, e.start, e.end);
      }
      const key = e.callee.computed ? this.eval(e.callee.prop, scope) : (e.callee.prop as { v: string }).v;
      callee = getMember(self, key, e.callee, this);
    } else callee = this.eval(e.callee, scope);
    if (callee == null && e.optional) return undefined;
    const args = this.args(e.args, scope);
    return this.call(callee, args, e);
  }

  args(list: (Expr | SpreadExpr)[], scope: Scope): unknown[] {
    const out: unknown[] = [];
    for (const a of list) {
      if (a.t === "spread") {
        const v = this.eval(a.arg, scope);
        if (Array.isArray(v)) out.push(...v);
      } else out.push(this.eval(a, scope));
    }
    return out;
  }

  call(callee: unknown, args: unknown[], at?: { start: number; end: number }): unknown {
    this.tick(at);
    if (isFnValue(callee)) {
      const local = new Scope(callee.scope);
      callee.params.forEach((p, k) => bindParam(this, p, args[k], local));
      if (Array.isArray(callee.body)) {
        try {
          this.block(callee.body, local);
        } catch (signal) {
          if (signal instanceof ReturnSignal) return signal.value;
          throw signal;
        }
        return undefined;
      }
      return this.eval(callee.body, local);
    }
    // Data still loading flows through calls: load(p).filter(...).map(...) and
    // sum(load(p), "ms") stay pending until the file arrives, instead of failing.
    if (isPendingValue(callee)) return callee;
    if (typeof callee === "function") {
      if (!SAFE_NATIVE.has(callee)) throw new IrisError("That function can't be called from Iris", at?.start, at?.end);
      const pending = args.find(isPendingValue);
      if (pending) return pending;
      return (callee as (...a: unknown[]) => unknown)(...args);
    }
    throw new IrisError(`${at ? "This" : "That"} is not a function`, at?.start, at?.end);
  }

  block(stmts: Stmt[], scope: Scope) {
    for (const st of stmts) {
      this.tick();
      switch (st.s) {
        case "expr": {
          const v = this.eval(st.expr, scope);
          if (this.collected) {
            if (isActionValue(v)) this.collected.push(v);
            else if (Array.isArray(v)) v.filter(isActionValue).forEach((a) => this.collected!.push(a));
          }
          break;
        }
        case "return":
          throw new ReturnSignal(st.expr ? this.eval(st.expr, scope) : undefined);
        case "const":
          scope.vars.set(st.name, this.eval(st.value, scope));
          break;
        case "if":
          if (this.eval(st.test, scope)) this.block(st.then, new Scope(scope));
          else if (st.else) this.block(st.else, new Scope(scope));
          break;
      }
    }
  }

  /** Wraps an Iris function so native code (Array.prototype.map) can call it. */
  toJs(fn: unknown, what: string): (...a: unknown[]) => unknown {
    if (isFnValue(fn)) return (...a: unknown[]) => this.call(fn, a);
    if (typeof fn === "function" && SAFE_NATIVE.has(fn)) return fn as (...a: unknown[]) => unknown;
    throw new IrisError(`${what} needs a function, like (item) => item.name`);
  }
}

function bindParam(it: Interpreter, p: Param, arg: unknown, scope: Scope) {
  if (p.kind === "name") {
    scope.vars.set(p.name, arg === undefined && p.def ? it.eval(p.def, scope) : arg);
  } else if (p.kind === "obj") {
    const o = (arg ?? {}) as Record<string, unknown>;
    for (const n of p.names) {
      const v = typeof o === "object" && Object.hasOwn(o, n.key) ? o[n.key] : undefined;
      scope.vars.set(n.local, v === undefined && n.def ? it.eval(n.def, scope) : v);
    }
  } else {
    const a = Array.isArray(arg) ? arg : [];
    p.names.forEach((n, k) => {
      if (n) scope.vars.set(n, a[k]);
    });
  }
}

/** Numeric conversion that never invokes native Array.prototype.toString() on nested lists. */
function toNum(v: unknown, depth = 0): number {
  if (typeof v === "number") return v;
  if (typeof v === "boolean" || v === null) return Number(v);
  if (v === undefined) return NaN;
  if (typeof v === "string") return Number(v);
  if (Array.isArray(v)) {
    if (v.length === 0) return 0;
    if (v.length === 1 && depth < 16) return toNum(v[0], depth + 1);
    return NaN;
  }
  return NaN;
}

export function binary(op: string, l: unknown, r: unknown): unknown {
  switch (op) {
    case "+":
      if (typeof l === "string" || typeof r === "string" || (typeof l === "object" && l !== null) || (typeof r === "object" && r !== null)) {
        const a = toText(l);
        const b = toText(r);
        if (a.length + b.length > MAX_STRING) throw tooLongText("Joining these strings with +");
        return a + b;
      }
      return toNum(l) + toNum(r);
    case "-":
      return toNum(l) - toNum(r);
    case "*":
      return toNum(l) * toNum(r);
    case "/":
      return toNum(l) / toNum(r);
    case "%":
      return toNum(l) % toNum(r);
    case "**":
      return toNum(l) ** toNum(r);
    case "==":
    case "===":
      return l === r || (l == null && r == null) || (typeof l !== typeof r && (typeof l === "number" || typeof r === "number") && !Array.isArray(l) && !Array.isArray(r) && plainString(l) === plainString(r));
    case "!=":
    case "!==":
      return !binary("==", l, r);
    case "<":
      return typeof l === "string" && typeof r === "string" ? l < r : toNum(l) < toNum(r);
    case ">":
      return typeof l === "string" && typeof r === "string" ? l > r : toNum(l) > toNum(r);
    case "<=":
      return typeof l === "string" && typeof r === "string" ? l <= r : toNum(l) <= toNum(r);
    case ">=":
      return typeof l === "string" && typeof r === "string" ? l >= r : toNum(l) >= toNum(r);
  }
  throw new IrisError(`Unknown operator ${op}`);
}

/** How a value reads as text inside prose or a template string. At most MAX_STRING characters: a list or object shared many times inside itself can't blow up. */
export function toText(v: unknown): string {
  // Scalars first, with nothing allocated: grids and tables call this for every cell.
  if (typeof v === "string") return v;
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6);
  if (v == null || v === false || v === true) return v === true ? "true" : v === false ? "false" : "";
  return textOf(v, { left: MAX_STRING }, new Set());
}

function textOf(v: unknown, room: { left: number }, seen: Set<unknown>): string {
  const spend = (s: string) => {
    room.left -= s.length;
    if (room.left < 0) throw tooLongText("This text");
    return s;
  };
  if (v == null || v === false || v === true) return v === true ? "true" : v === false ? "false" : "";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6);
  if (typeof v === "string") return v;
  if (Array.isArray(v)) {
    // A list inside itself reads as empty here.
    if (seen.has(v)) return "";
    seen.add(v);
    const parts: string[] = [];
    for (let k = 0; k < v.length; k++) parts.push(spend((k ? ", " : "") + textOf(v[k], room, seen)));
    seen.delete(v);
    return parts.join("");
  }
  if (isElementValue(v)) return `<${v.node.name}>`;
  if (isFnValue(v)) return "(function)";
  if (isPendingValue(v)) return "…";
  try {
    // JSON spells out a shared object every time it appears, so its size is counted as it goes.
    let left = room.left;
    return spend(
      JSON.stringify(v, (k, x) => {
        left -= k.length + (typeof x === "string" ? x.length : 4);
        if (left < 0) throw tooLongText("This text");
        return x;
      }) ?? "",
    );
  } catch (error) {
    if (error instanceof IrisError) throw error;
    return plainString(v);
  }
}

function plainCopy(v: object): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v)) if (!BLOCKED.has(k)) out[k] = (v as Record<string, unknown>)[k];
  return out;
}

function setPath(base: unknown, path: unknown[], value: unknown, at: { start: number; end: number }, it: Interpreter): unknown {
  if (path.length === 0) return value;
  const [head, ...rest] = path;
  if (Array.isArray(base)) {
    const copy = base.slice();
    const k = toNum(head);
    if (!Number.isInteger(k) || k < 0 || k > 100_000) throw new IrisError("A list index must be a whole number", at.start, at.end);
    copy[k] = setPath(copy[k], rest, value, at, it);
    return copy;
  }
  const key = typeof head === "number" ? String(head) : nativeText(head, it);
  if (BLOCKED.has(key)) throw new IrisError(`"${key}" can't be assigned`, at.start, at.end);
  const obj = base && typeof base === "object" ? plainCopy(base) : {};
  obj[key] = setPath(obj[key], rest, value, at, it);
  return obj;
}

const exprName = (e: Expr): string => {
  if (e.t === "id") return e.name;
  if (e.t === "mem" && !e.computed) return `${exprName(e.obj)}.${(e.prop as { v: string }).v}`;
  if (e.t === "mem") return `${exprName(e.obj)}[…]`;
  if (e.t === "call") return `${exprName(e.callee)}(…)`;
  return "the value";
};

function describeProp(e: Extract<Expr, { t: "mem" }>, it: Interpreter, scope: Scope): string {
  if (!e.computed) return `"${(e.prop as { v: string }).v}"`;
  try {
    const t = toText(it.eval(e.prop, scope));
    return `[${JSON.stringify(t.length > 80 ? `${t.slice(0, 77)}...` : t)}]`;
  } catch {
    return "a field";
  }
}

const ARRAY_METHODS = new Set([
  "map", "filter", "find", "findIndex", "findLast", "findLastIndex", "some", "every", "reduce", "reduceRight", "slice", "concat",
  "join", "includes", "indexOf", "lastIndexOf", "flat", "flatMap", "at", "sort", "reverse", "forEach", "entries", "keys", "values",
]);
const STRING_METHODS = new Set([
  "toUpperCase", "toLowerCase", "trim", "trimStart", "trimEnd", "split", "slice", "substring", "includes", "startsWith", "endsWith",
  "indexOf", "lastIndexOf", "replace", "replaceAll", "padStart", "padEnd", "repeat", "at", "charAt", "localeCompare", "toString", "concat",
]);
const NUMBER_METHODS = new Set(["toFixed", "toPrecision", "toLocaleString", "toString"]);
const FN_ARG_METHODS = new Set(["map", "filter", "find", "findIndex", "findLast", "findLastIndex", "some", "every", "reduce", "reduceRight", "flatMap", "forEach", "sort"]);

const STRING_FIRST_ARG_METHODS = new Set(["split", "includes", "startsWith", "endsWith", "indexOf", "lastIndexOf"]);
const STRING_NUM_ARG_METHODS = new Set(["slice", "substring", "at", "charAt"]);

function getMember(obj: unknown, keyRaw: unknown, at: { start: number; end: number }, it: Interpreter): unknown {
  const key = typeof keyRaw === "number" ? keyRaw : nativeText(keyRaw, it);
  if (typeof key === "string" && BLOCKED.has(key)) throw new IrisError(`"${key}" can't be read`, at.start, at.end);
  if (Array.isArray(obj)) {
    if (key === "length") return obj.length;
    if (typeof key === "number" || /^\d+$/.test(key)) return obj[Number(key)];
    if (typeof key === "string" && ARRAY_METHODS.has(key)) return arrayMethod(obj, key, it);
    return undefined;
  }
  if (typeof obj === "string") {
    if (key === "length") return obj.length;
    if (typeof key === "number" || /^\d+$/.test(key)) return obj[Number(key)];
    if (typeof key === "string" && STRING_METHODS.has(key)) {
      return markSafe((...args: unknown[]) => {
        if ((key === "replace" || key === "replaceAll" || key === "split") && args.some((a) => a instanceof RegExp)) {
          throw new IrisError("Patterns are plain text in Iris");
        }
        const native = args.map((a) => (isFnValue(a) ? it.toJs(a, key) : a));
        if (key === "repeat" || key === "padStart" || key === "padEnd" || key === "replaceAll" || key === "replace" || key === "concat") {
          return boundedString(obj, key, native, it);
        }
        if (key === "localeCompare") {
          const cmp = native[0] === undefined ? "undefined" : nativeText(native[0], it);
          return typeof native[1] === "string" ? obj.localeCompare(cmp, native[1]) : obj.localeCompare(cmp);
        }
        if (STRING_FIRST_ARG_METHODS.has(key)) {
          if (native[0] !== undefined) native[0] = nativeText(native[0], it);
          if (native[1] !== undefined) native[1] = toNum(native[1]);
        } else if (STRING_NUM_ARG_METHODS.has(key)) {
          for (let k = 0; k < native.length; k++) if (native[k] !== undefined) native[k] = toNum(native[k]);
        }
        return (String.prototype[key as keyof string] as (...a: unknown[]) => unknown).apply(obj, native);
      });
    }
    return undefined;
  }
  if (typeof obj === "number") {
    if (typeof key === "string" && NUMBER_METHODS.has(key)) {
      return markSafe((...args: unknown[]) => {
        if (key === "toLocaleString") return typeof args[0] === "string" ? obj.toLocaleString(args[0]) : obj.toLocaleString();
        const safe = args.map((x) => (x === undefined ? undefined : toNum(x)));
        return (Number.prototype[key as keyof number] as (...a: unknown[]) => unknown).apply(obj, safe);
      });
    }
    return undefined;
  }
  if (typeof obj === "object" && obj !== null) {
    if (isElementValue(obj) || isFnValue(obj) || isActionValue(obj)) return undefined;
    if (isPendingValue(obj)) return obj;
    const proto = Object.getPrototypeOf(obj);
    if (proto !== Object.prototype && proto !== null) {
      // Host-provided namespaces (Math) are frozen plain objects too; anything else is opaque.
      return undefined;
    }
    return Object.hasOwn(obj, key) ? (obj as Record<string, unknown>)[key as string] : undefined;
  }
  return undefined;
}

function arrayMethod(arr: unknown[], key: string, it: Interpreter): (...a: unknown[]) => unknown {
  return markSafe((...args: unknown[]) => {
    const a = args.map((x, k) => (k === 0 && FN_ARG_METHODS.has(key) ? it.toJs(x, `${key}()`) : isFnValue(x) ? it.toJs(x, key) : x));
    switch (key) {
      case "sort": {
        // A custom comparator ticks through call(); the default order is charged up front.
        const cmp = a[0] as ((x: unknown, y: unknown) => number) | undefined;
        if (!cmp) it.chargeSort(arr.length);
        return arr.slice().sort(cmp ?? compareValues);
      }
      case "concat": {
        let n = arr.length;
        for (const x of a) n += Array.isArray(x) ? x.length : 1;
        if (n > MAX_LIST) throw new IrisError(`concat() would make a list of ${n.toLocaleString("en-US")} items; the limit is ${MAX_LIST.toLocaleString("en-US")}`);
        it.chargeItems(n);
        return arr.concat(...a);
      }
      case "flat":
        return flatten(arr, a[0] === undefined ? 1 : toNum(a[0]), it, []);
      case "slice":
      case "at":
        return (Array.prototype[key] as (...x: unknown[]) => unknown).apply(arr, a.map((x) => (x === undefined ? undefined : toNum(x))));
      case "includes":
      case "indexOf":
      case "lastIndexOf":
        return (Array.prototype[key] as (...x: unknown[]) => unknown).apply(arr, a.length > 1 && a[1] !== undefined ? [a[0], toNum(a[1])] : a);
      case "flatMap": {
        const fn = a[0] as (v: unknown, k: number) => unknown;
        const out: unknown[] = [];
        for (let k = 0; k < arr.length; k++) {
          const v = fn(arr[k], k);
          if (Array.isArray(v)) {
            if (out.length + v.length > MAX_LIST) throw tooLong("flatMap()");
            it.chargeItems(v.length);
            for (const x of v) out.push(x);
          } else {
            if (out.length + 1 > MAX_LIST) throw tooLong("flatMap()");
            out.push(v);
          }
        }
        return out;
      }
      case "join":
        return joinList(arr, a[0] === undefined ? "," : nativeText(a[0], it), it, new Set());
      case "reverse":
        return arr.slice().reverse();
      case "entries":
        return arr.map((v, k) => [k, v]);
      case "keys":
        return arr.map((_, k) => k);
      case "values":
        return arr.slice();
      case "map":
      case "filter":
      case "find":
      case "findIndex":
      case "findLast":
      case "findLastIndex":
      case "some":
      case "every":
      case "forEach": {
        const fn = a[0] as (v: unknown, k: number) => unknown;
        // Pass (item, index) only: the third array argument would leak a mutable array.
        return (arr as unknown as Record<string, (f: unknown) => unknown>)[key]((v: unknown, k: number) => fn(v, k));
      }
      default:
        return (Array.prototype[key as keyof unknown[]] as (...x: unknown[]) => unknown).apply(arr, a);
    }
  });
}

const tooLong = (what: string) => new IrisError(`${what} would make a list of over ${MAX_LIST.toLocaleString("en-US")} items`);
const tooLongText = (what: string, at?: { start: number; end: number }) => new IrisError(`${what} would make text over ${MAX_STRING.toLocaleString("en-US")} characters`, at?.start, at?.end);

/** flat(depth), charged per item and capped, so shared nested lists can't blow up. */
function flatten(arr: unknown[], depth: number, it: Interpreter, out: unknown[]): unknown[] {
  it.chargeItems(arr.length);
  for (const x of arr) {
    if (Array.isArray(x) && depth >= 1) flatten(x, depth - 1, it, out);
    else {
      if (out.length >= MAX_LIST) throw tooLong("flat()");
      out.push(x);
    }
  }
  return out;
}

/** Array#join's text, built with a length cap. Nested lists join with commas, like the native one. */
function joinList(arr: unknown[], sep: string, it: Interpreter, seen: Set<unknown>): string {
  it.chargeItems(arr.length);
  // A list inside itself reads as empty, as Array#join does.
  seen.add(arr);
  const parts: string[] = [];
  let len = 0;
  for (let k = 0; k < arr.length; k++) {
    const x = arr[k];
    const part = x == null ? "" : Array.isArray(x) ? (seen.has(x) ? "" : joinList(x, ",", it, seen)) : plainString(x);
    len += part.length + (k ? sep.length : 0);
    if (len > MAX_STRING) throw tooLongText("join()");
    parts.push(part);
  }
  seen.delete(arr);
  return parts.join(sep);
}

/** String(x) with a cap, as native string methods read their arguments. */
function nativeText(x: unknown, it: Interpreter): string {
  return Array.isArray(x) ? joinList(x, ",", it, new Set()) : plainString(x);
}

/** String(x), except that a null-prototype object (groupBy's result) reads like any other object instead of throwing. */
export function plainString(x: unknown): string {
  return typeof x === "object" && x !== null && Object.getPrototypeOf(x) === null ? "[object Object]" : String(x);
}

const count = (s: string, sub: string): number => {
  if (!sub) return s.length + 1;
  let n = 0;
  for (let at = s.indexOf(sub); at !== -1; at = s.indexOf(sub, at + sub.length)) n++;
  return n;
};

/**
 * The string methods that can build more text than they were given, with the result's length
 * checked before it is allocated (or, for a replacer function, while it runs).
 */
function boundedString(s: string, key: string, args: unknown[], it: Interpreter): string {
  let bound = 0;
  if (key === "repeat") {
    const n = toNum(args[0]);
    args = [n];
    bound = s.length * Math.max(0, n || 0);
  } else if (key === "padStart" || key === "padEnd") {
    const n = toNum(args[0]);
    bound = n || 0;
    args = args[1] !== undefined ? [n, nativeText(args[1], it)] : [n];
  } else if (key === "concat") {
    // Each argument as the native method reads it, but built with a cap: a nested list joins with commas.
    args = args.map((x) => nativeText(x, it));
    bound = args.reduce<number>((n, x) => n + (x as string).length, s.length);
  } else {
    const search = nativeText(args[0], it);
    args = [search, typeof args[1] === "function" ? args[1] : nativeText(args[1], it)];
    const n = key === "replace" ? Math.min(1, count(s, search)) : count(s, search);
    const repl = args[1];
    if (typeof repl === "function") {
      let total = s.length;
      const wrapped = (...m: unknown[]) => {
        const out = nativeText(repl(...m), it);
        total += out.length;
        if (total > MAX_STRING) throw tooLongText(`${key}()`);
        return out;
      };
      return (String.prototype[key as "replace"] as (a: unknown, b: unknown) => string).call(s, search, wrapped);
    }
    const r = repl as string;
    // $& $` $' each paste in up to the whole string.
    const perMatch = r.length + count(r, "$") * s.length;
    bound = s.length + n * perMatch;
    it.chargeItems(n);
  }
  if (bound > MAX_STRING) throw tooLongText(`${key}()`);
  return (String.prototype[key as keyof string] as (...a: unknown[]) => string).apply(s, args);
}

/** A stable key for a value that may hold Iris functions: a function counts by where it was written. */
export function signature(v: unknown): string {
  try {
    return JSON.stringify(v, (_, x) => (isFnValue(x) ? `fn@${(x.body as { start?: number }).start ?? ""}` : x)) ?? "";
  } catch {
    return String(Math.random());
  }
}

// localeCompare builds a collator on every call; one shared collator is ~30x faster on a big sort.
const collator = new Intl.Collator(undefined, { numeric: true });

/** The default order: numbers numerically, everything else as text with numbers in it read as numbers. */
export function compareValues(a: unknown, b: unknown): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return collator.compare(toText(a), toText(b));
}

export const defaultCompare = compareValues;
