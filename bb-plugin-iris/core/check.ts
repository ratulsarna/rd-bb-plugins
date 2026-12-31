// Checks a block the way a person would meet it: every tag known, every
// required prop present, every expression evaluated, and every input moved to
// its extremes. Used by the iris_check tool, `bb iris check`, and tests.

import { betterWay } from "./better";
import { TONES, normalizeTone } from "./tones";
import type { ElementNode, Expr, Node } from "./ast";
import { findComponent, ALL_TAG_NAMES, type ComponentSpec, type PropSpec } from "./catalog";
import { IrisError, Scope, isActionValue, isElementValue, isFnValue, isPendingValue, toText } from "./evaluate";
import { FORMAT_NAMES } from "./format";
import { CardRuntime, DECLARATION_TAGS, type LoadResult, type Program, type RuntimeOptions, asIrisError, compile, position } from "./program";
import { didYouMean, collapse } from "./text";
import { CONTENT_CHECKS, isNotice } from "./content-checks";
import { arrangement, normalizeKanban } from "./kanban";
import { looksSecret } from "./envcheck";
import { answerFor, readCurves } from "./motion";
import { normalizeProposals } from "./proposals";
import { readabilityHint, shapeHint } from "./shape-hints";

export interface Issue {
  severity: "error" | "warning";
  message: string;
  line: number;
  col: number;
  /** The state values in effect when this showed up (inputs moved), if any. */
  when?: string;
}

export interface CheckReport {
  ok: boolean;
  issues: Issue[];
  /** A text rendering of what the person will see, for the agent. */
  outline: string;
  components: string[];
}

const HTML_HINTS: Record<string, string> = {
  div: "Stack or Row", span: "Text", p: "Text", h1: "Heading", h2: "Heading", h3: "Heading", ul: "List", ol: "List", li: "Item",
  table: "Table", img: "Image", a: "Link", button: "Button", input: "Input", select: "Select", pre: "Code", code: "Code",
  section: "Card", hr: "Divider", label: "Text", strong: "Text with **bold**", b: "Text with **bold**",
};

const CHECK_NOW = () => Date.parse("2026-01-01T12:00:00Z");

export function check(source: string, options: RuntimeOptions = {}): CheckReport {
  const program = compile(source);
  const issues: Issue[] = [];
  const seen = new Set<string>();
  const used = new Set<string>();
  // A block that compares settings may hold a value by mistake; its report must not pass one on.
  const quiet = (t: string) => (used.has("EnvCheck") ? withoutValues(t) : t);
  const add = (severity: Issue["severity"], said: string, at: number, moved?: string) => {
    // A JSON error quotes a piece of the file, which here may be a real .env.
    const message = used.has("EnvCheck") ? withoutValues(said.replace(/(is not valid [A-Z]+): [\s\S]*/, "$1")) : said;
    const when = moved && quiet(moved);
    const { line, col } = position(source, at);
    const key = `${message}@${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    issues.push({ severity, message, line, col, when });
  };
  if (program.error) add("error", program.error.message, program.error.start);
  else if (program.incomplete) add("error", "The block ends before every tag is closed", source.length);

  staticCheck(program.nodes, add, used, program);

  const now = options.now ?? CHECK_NOW;
  const runtime = new CardRuntime(program, { ...options, now });
  for (const [name, err] of runtime.initErrors) add("error", `<state ${name}>: ${err.message}`, err.start ?? 0);
  const outline: string[] = [];
  walk(program.nodes, runtime, runtime.globals, 0, outline, (err) => add("error", err.message, err.start ?? 0), (message, at) => add("warning", message, at));

  // Move every input to its extremes and see what breaks.
  for (const variant of inputVariants(program, runtime)) {
    const r = new CardRuntime(program, { ...options, now });
    for (const [k, v] of Object.entries(variant)) r.state.set(k, v);
    const when = Object.entries(variant)
      .map(([k, v]) => `${k} = ${JSON.stringify(v)}`)
      .join(", ");
    walk(program.nodes, r, r.globals, 0, [], (err) => add("error", err.message, err.start ?? 0, when));
  }

  return { ok: !issues.some((i) => i.severity === "error"), issues, outline: quiet(outline.join("\n")), components: [...used] };
}

/** Text without what a credential looks like. */
const withoutValues = (t: string) => t.replace(/[A-Za-z0-9_+/.-]{10,}/g, (w) => (looksSecret(w) ? "(left out)" : w));

/**
 * What went wrong in one of EnvCheck's props, in words that repeat nothing written there: an
 * unquoted value reads as a name, and an error would say it back.
 */
function envError(e: IrisError, prop: string): IrisError {
  const load = /^load\("[^"]*"\): (?:.* is not valid [A-Z]+|not found|no such file)/i.exec(e.message)?.[0];
  const why = load ?? (e.message.startsWith("load(") ? "load() couldn't read its file" : / is not defined/.test(e.message) ? "a name in it is not defined: put setting names in quotes, and declare the rest with <state> or <let>" : "it couldn't be worked out");
  return new IrisError(`<EnvCheck${prop === "..." ? "" : ` ${prop}`}>: ${why}`, e.start, e.end);
}

/** The key a load() call reads under, as RuntimeOptions.preloaded keys it. */
export const loadKey = (path: string, raw: boolean, tail?: boolean) => `${tail ? "tail:" : raw ? "raw:" : ""}${path}`;

/**
 * Every source the card's load() calls ask for, found in one light pass: the card and each input
 * variant evaluated once, without the outline, hints or data checks a full check() adds. Loads stay
 * pending, so nothing is read here.
 */
export function loadRequests(source: string, options: Pick<RuntimeOptions, "saved" | "now" | "budget"> = {}): string[] {
  const program = compile(source);
  if (program.error) return [];
  const asked = new Set<string>();
  const load = (p: string, raw: boolean, tail?: boolean) => (asked.add(loadKey(p, raw, tail)), new Promise<LoadResult>(() => undefined));
  const now = options.now ?? CHECK_NOW;
  const base = new CardRuntime(program, { ...options, now, load });
  const ignore = () => undefined;
  walk(program.nodes, base, base.globals, 0, [], ignore, undefined, true);
  for (const variant of inputVariants(program, base)) {
    const r = new CardRuntime(program, { ...options, now, load });
    for (const [k, v] of Object.entries(variant)) r.state.set(k, v);
    walk(program.nodes, r, r.globals, 0, [], ignore, undefined, true);
  }
  return [...asked];
}

function staticCheck(nodes: Node[], add: (s: Issue["severity"], m: string, at: number) => void, used: Set<string>, program: Program) {
  const stateNames = new Set(program.states.map((s) => s.name));
  const visit = (list: Node[]) => {
    for (const n of list) {
      if (n.kind === "expr") visitExpr(n.expr);
      if (n.kind !== "element") continue;
      if (n.name === "" || DECLARATION_TAGS.has(n.name)) {
        visit(n.children);
        continue;
      }
      const spec = findComponent(n.name);
      if (!spec) {
        const hint = HTML_HINTS[n.name.toLowerCase()] ?? didYouMean(n.name, ALL_TAG_NAMES);
        add("error", `<${n.name}> is not an Iris component${hint ? `. Use ${hint}` : ""}`, n.start);
        visit(n.children);
        continue;
      }
      used.add(spec.name);
      checkProps(n, spec, add, stateNames);
      if (spec.children === "none" && n.children.some((c) => c.kind !== "text" || c.value.trim())) {
        add("warning", `<${spec.name}> ignores children; pass data through its props`, n.start);
      }
      visit(n.children);
      for (const a of n.attrs) if (a.value) visitExpr(a.value);
    }
  };
  const visitExpr = (e: unknown) => {
    // JSX inside expressions: check those tags too.
    if (!e || typeof e !== "object") return;
    const x = e as { t?: string; el?: ElementNode };
    if (x.t === "jsx" && x.el) {
      visit([x.el]);
      return;
    }
    for (const v of Object.values(e)) {
      if (Array.isArray(v)) v.forEach(visitExpr);
      else if (v && typeof v === "object") visitExpr(v);
    }
  };
  visit(nodes);
}

/** Props whose value can be written between a raw, text or markdown component's tags instead. */
const CHILD_PROPS = new Set(["children", "text", "patch", "content", "code", "source", "markdown", "log"]);

function checkProps(n: ElementNode, spec: ComponentSpec, add: (s: Issue["severity"], m: string, at: number) => void, stateNames: Set<string>) {
  const given = new Set(n.attrs.map((a) => a.name));
  const hasSpread = given.has("...");
  for (const a of n.attrs) {
    if (a.name === "..." || a.name === "key") continue;
    const prop = spec.props[a.name];
    if (!prop) {
      const hint = didYouMean(a.name, Object.keys(spec.props));
      const written = spec.name === "EnvCheck" ? "by that name" : `"${a.name}"`;
      add("warning", `<${spec.name}> has no prop ${written}${hint ? `. Did you mean ${hint}?` : `. Props: ${Object.keys(spec.props).join(", ") || "none"}`}`, a.start);
      continue;
    }
    if (a.value?.t === "lit") literalCheck(spec, a.name, prop, a.value.v, a.start, add);
    if (prop.type === "state" && a.value?.t === "lit" && typeof a.value.v === "string" && !stateNames.has(a.value.v)) {
      add("error", `<${spec.name} bind="${a.value.v}">: there is no <state ${a.value.v}={...} />`, a.start);
    }
    if (prop.type === "state" && a.value && a.value.t !== "lit") {
      add("error", `<${spec.name}> bind takes the state's name in quotes: bind="${a.value.t === "id" ? a.value.name : "name"}"`, a.start);
    }
  }
  if (hasSpread) return;
  const hasChildren = n.children.some((c) => c.kind !== "text" || c.value.trim());
  for (const [name, prop] of Object.entries(spec.props)) {
    if (!prop.required || given.has(name)) continue;
    // Children stand in only for the prop that holds the content itself (a Diff's patch, a
    // DocReview's text), never for the others: <Diff> still needs its path, <Empty> its title.
    if ((spec.children === "raw" || spec.children === "text" || spec.children === "markdown") && hasChildren && CHILD_PROPS.has(name)) continue;
    add("error", `<${spec.name}> needs ${name} (${prop.doc})`, n.start);
  }
}

function literalCheck(spec: ComponentSpec, name: string, prop: PropSpec, v: unknown, at: number, add: (s: Issue["severity"], m: string, at: number) => void) {
  // "better" reads lower, higher, less and more as down and up, in every component that has it.
  const betterWord = name === "better" && prop.values?.includes("up") && betterWay(v) !== undefined && prop.values.includes(betterWay(v) as string);
  if ((prop.type === "enum" || prop.type === "tone") && prop.values && typeof v === "string" && !prop.values.includes(v) && !(prop.type === "tone" && normalizeTone(v)) && !betterWord) {
    const hint = didYouMean(v, prop.values);
    add("error", `<${spec.name} ${name}="${v}">: use one of ${prop.values.join(", ")}${hint ? ` (did you mean ${hint}?)` : ""}`, at);
  }
  if (prop.type === "number" && typeof v === "string") {
    add(Number.isNaN(Number(v)) ? "error" : "warning", `<${spec.name}> ${name} is a number: write ${name}={${v}}`, at);
  }
  if (prop.type === "format" && typeof v === "string" && !(FORMAT_NAMES as readonly string[]).includes(v)) {
    add("error", `<${spec.name} ${name}="${v}">: formats are ${FORMAT_NAMES.join(", ")}`, at);
  }
}

/** Notes on what won't fit a chat column (about 680 px wide, 360 on a phone), from the evaluated props. */
const CHAT_PX = 680;
function layoutHints(name: string, props: Record<string, unknown>, n: ElementNode): string[] {
  const out: string[] = [];
  const kids = n.children.filter((c) => c.kind !== "text" || c.value.trim()).length;
  const text = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
  const childText = n.children.map((c) => (c.kind === "text" ? c.value : "")).join("").trim();
  if (name === "Row" && kids > 4) out.push(`puts ${kids} items side by side: at chat width each gets about ${Math.floor(CHAT_PX / kids)} px. Use <Grid columns={3}> or split it into two Rows.`);
  if (name === "Grid" && typeof props.columns === "number" && props.columns > 4) out.push(`has ${props.columns} columns: tiles get narrow at chat width. Use 3 or 4.`);
  if (name === "Table") {
    const cols = Array.isArray(props.columns) ? props.columns.length : Array.isArray(props.rows) && props.rows[0] && typeof props.rows[0] === "object" && !Array.isArray(props.rows[0]) ? Object.keys(props.rows[0] as object).length : 0;
    if (cols > 6) out.push(`has ${cols} columns: about 5 fit the chat width before it scrolls, and phones stack each row. Keep the columns that matter, or use DataGrid for wide data.`);
  }
  if (name === "Metric" && text(props.value).length > 16) out.push(`value "${text(props.value).slice(0, 40)}" is long for a Metric and wraps; keep the number in value and put words in note or unit.`);
  if (name === "Badge" && (text(props.children) || childText).length > 28) out.push("text is long for a Badge: keep it to one to three words.");
  if (name === "Card" && text(props.title).length > 70) out.push("title is long and wraps: move detail into subtitle.");
  if (name === "Tabs" && kids > 6) out.push(`has ${kids} tabs: they scroll sideways at chat width. Group them, or use Details.`);
  if (name === "Chart" && Array.isArray(props.data) && props.data.length > 40 && (props.type === "bar" || props.type === "hbar")) out.push(`draws ${props.data.length} bars: labels thin out. Aggregate them, or use a line chart.`);
  if (name === "Decision" && Array.isArray(props.criteria) && props.criteria.length > 6) out.push(`weighs ${props.criteria.length} criteria: past 6 the sliders crowd out the ranking. Keep the ones that decide it.`);
  return out;
}

type Hint = (message: string, at: number) => void;

/**
 * Evaluates everything the renderer would, writing a readable outline. hint (the main pass only)
 * collects warnings; light (load collection) skips the outline's data checks and sample calls.
 */
function walk(nodes: Node[], rt: CardRuntime, scope: Scope, depth: number, out: string[], fail: (e: IrisError) => void, hint?: Hint, light = false) {
  const pad = "  ".repeat(depth);
  for (const n of nodes) {
    if (n.kind === "text") {
      const t = collapse(n.value).trim();
      if (t) out.push(`${pad}${t.length > 160 ? `${t.slice(0, 157)}...` : t}`);
      continue;
    }
    if (n.kind === "expr") {
      try {
        rt.interp.steps = 0;
        const v = rt.interp.eval(n.expr, scope);
        renderValue(v, rt, depth, out, fail, hint, light);
      } catch (cause) {
        fail(asIrisError(cause, n));
      }
      continue;
    }
    if (DECLARATION_TAGS.has(n.name)) {
      if (n.name === "let") {
        for (const a of n.attrs) {
          try {
            rt.getLet(a.name);
          } catch (cause) {
            fail(asIrisError(cause, a));
          }
        }
      }
      continue;
    }
    const spec = findComponent(n.name);
    const { props, errors } = rt.props(n, scope);
    for (const [k, e] of errors) fail(spec?.name === "EnvCheck" ? envError(e, k) : e);
    if (n.name === "") {
      walk(n.children, rt, scope, depth, out, fail, hint, light);
      continue;
    }
    if (!spec) continue;
    if (light) {
      for (const v of Object.values(props)) if (isElementValue(v)) renderValue(v, rt, depth + 1, out, fail, undefined, true);
      if (spec.children !== "raw") walk(n.children, rt, scope, depth + 1, out, fail, undefined, true);
      continue;
    }
    if (spec.name === "EnvCheck") {
      // Nothing it was given is repeated: not its caption, its children or an element in a prop.
      out.push(`${pad}EnvCheck`);
      for (const [k, prop] of Object.entries(spec.props)) if (prop.required && props[k] === undefined && !errors.has(k) && n.attrs.some((a) => a.name === k)) hint?.(`<EnvCheck ${k}> is empty`, n.start);
      for (const problem of CONTENT_CHECKS.EnvCheck?.(props, "") ?? []) fail(new IrisError(`<EnvCheck> ${problem}`, n.start, n.end));
      continue;
    }
    out.push(`${pad}${describe(spec, props)}`);
    if (hint) for (const h of layoutHints(spec.name, props, n)) hint(`<${spec.name}> ${h}`, n.start);
    if (hint) {
      const better = shapeHint(spec.name, props);
      if (better) hint(`<${spec.name}> ${better}`, n.start);
      const readable = readabilityHint(spec.name, props);
      if (readable) hint(`<${spec.name}> ${readable}`, n.start);
    }
    // A required prop that is written but comes out empty is usually a field name that the data
    // doesn't have (f.ship for f.ships): say so, with the fields it does have.
    if (hint) {
      for (const [k, prop] of Object.entries(spec.props)) {
        if (!prop.required || props[k] !== undefined) continue;
        const a = n.attrs.find((x) => x.name === k);
        if (!a?.value) continue;
        hint(`<${spec.name} ${k}> is empty${fieldsHint(a.value, rt, scope)}`, a.start);
      }
    }
    if (hint) evaluatedCheck(spec, n, props, hint);
    const text = spec.children === "raw" || spec.children === "text" || spec.children === "markdown" ? childText(n) : "";
    for (const problem of CONTENT_CHECKS[spec.name]?.(props, text) ?? []) {
      // A note that the view shows only part of the data is worth knowing, not an error.
      if (isNotice(problem)) hint?.(`<${spec.name}> ${problem}`, n.start);
      else fail(new IrisError(`<${spec.name}> ${problem}`, n.start, n.end));
    }
    for (const [k, v] of Object.entries(props)) {
      if (isElementValue(v)) renderValue(v, rt, depth + 1, out, fail, hint);
      const sample = spec.calls?.[k];
      if (sample && isFnValue(v)) {
        try {
          rt.interp.steps = 0;
          rt.interp.call(v, sample);
        } catch (cause) {
          const at = n.attrs.find((a) => a.name === k) ?? n;
          fail(new IrisError(`<${spec.name} ${k}> fails when called with (${sample.map((x) => JSON.stringify(x)).join(", ")}): ${cause instanceof Error ? cause.message : String(cause)}`, at.start, at.end));
        }
      }
    }
    // Column render and tone functions run once per row: try them on the first row.
    if (Array.isArray(props.columns)) columnCheck(spec, n, props, rt, depth, out, fail, hint);
    if (spec.children !== "raw") walk(n.children, rt, scope, depth + 1, out, fail, hint);
  }
}

/** The text written between a raw, text or markdown component's tags. */
function childText(n: ElementNode): string {
  return n.children.map((c) => (c.kind === "text" ? c.value : "")).join("");
}

/**
 * Props written as expressions, checked once evaluated: an enum or tone that came out as a word
 * the component doesn't know, a number prop that came out as text. Literal props are checked
 * statically; these are warnings, since the value can depend on data.
 */
function evaluatedCheck(spec: ComponentSpec, n: ElementNode, props: Record<string, unknown>, hint: Hint) {
  for (const a of n.attrs) {
    if (!a.value || a.value.t === "lit" || a.name === "..." || a.name === "key") continue;
    const prop = spec.props[a.name];
    const v = props[a.name];
    if (!prop || v == null || v === "" || isPendingValue(v)) continue;
    if ((prop.type === "enum" || prop.type === "tone") && prop.values && typeof v === "string" && !prop.values.includes(v) && !(prop.type === "tone" && normalizeTone(v))) {
      const betterWord = a.name === "better" && prop.values.includes("up") && betterWay(v) !== undefined && prop.values.includes(betterWay(v) as string);
      if (!betterWord) hint(`<${spec.name} ${a.name}> came out as "${v.slice(0, 40)}": use one of ${prop.values.join(", ")}`, a.start);
    }
    if (prop.type === "number" && typeof v === "string" && Number.isNaN(Number(v))) hint(`<${spec.name} ${a.name}> came out as "${v.slice(0, 40)}", which isn't a number`, a.start);
  }
}

/** A Table or DataGrid column's render and tone functions, called with the first row as the view calls them. */
function columnCheck(spec: ComponentSpec, n: ElementNode, props: Record<string, unknown>, rt: CardRuntime, depth: number, out: string[], fail: (e: IrisError) => void, hint?: Hint) {
  const rows = props.rows ?? props.data;
  const first = Array.isArray(rows) ? rows[0] : undefined;
  if (!first || typeof first !== "object" || Array.isArray(first) || isPendingValue(first)) return;
  const at = n.attrs.find((a) => a.name === "columns") ?? n;
  for (const col of props.columns as unknown[]) {
    if (!col || typeof col !== "object" || Array.isArray(col)) continue;
    const c = col as Record<string, unknown>;
    const key = typeof c.key === "string" ? c.key : null;
    if (!key) continue;
    const value = (first as Record<string, unknown>)[key];
    for (const fn of ["render", "tone"] as const) {
      if (!isFnValue(c[fn])) continue;
      try {
        rt.interp.steps = 0;
        const result = rt.interp.call(c[fn], [value, first]);
        if (fn === "render") renderValue(result, rt, depth + 1, [], fail, hint);
        else if (hint && typeof result === "string" && result && !normalizeTone(result)) hint(`<${spec.name}> column "${key}" tone came out as "${result.slice(0, 40)}" for the first row: use one of ${TONES.join(", ")}`, at.start);
      } catch (cause) {
        fail(new IrisError(`<${spec.name}> column "${key}" ${fn} fails on the first row: ${cause instanceof Error ? cause.message : String(cause)}`, at.start, at.end));
      }
    }
  }
}

/** For x.field that came out empty: the fields x does have, when x is a plain object. */
function fieldsHint(e: Expr, rt: CardRuntime, scope: Scope): string {
  if (e.t !== "mem" || e.computed || e.prop.t !== "lit" || typeof e.prop.v !== "string") return "";
  const field = e.prop.v;
  try {
    rt.interp.steps = 0;
    const obj = rt.interp.eval(e.obj, scope);
    if (!obj || typeof obj !== "object" || Array.isArray(obj) || isPendingValue(obj)) return "";
    const keys = Object.keys(obj).slice(0, 12);
    return keys.length ? `: it has no field "${field}"; its fields are ${keys.join(", ")}` : "";
  } catch {
    return "";
  }
}

function renderValue(v: unknown, rt: CardRuntime, depth: number, out: string[], fail: (e: IrisError) => void, hint?: Hint, light = false) {
  if (Array.isArray(v)) {
    for (const x of v) renderValue(x, rt, depth, out, fail, hint, light);
    return;
  }
  if (isElementValue(v)) {
    walk([v.node], rt, v.scope, depth, out, fail, hint, light);
    return;
  }
  if (v == null || typeof v === "boolean" || isActionValue(v) || isFnValue(v)) return;
  if (isPendingValue(v)) {
    out.push(`${"  ".repeat(depth)}(loading ${v.path})`);
    return;
  }
  const t = toText(v);
  if (t) out.push(`${"  ".repeat(depth)}${t.length > 160 ? `${t.slice(0, 157)}...` : t}`);
}

function describe(spec: ComponentSpec, props: Record<string, unknown>): string {
  const bits: string[] = [];
  for (const key of ["title", "label", "name", "value", "type", "status", "path", "command"]) {
    const v = props[key];
    if (v == null || typeof v === "object" || typeof v === "function") continue;
    bits.push(`${key}: ${String(v).slice(0, 60)}`);
  }
  for (const key of ["rows", "data", "items", "steps", "options", "values", "results", "events", "tasks", "parts"]) {
    const v = props[key];
    if (Array.isArray(v)) bits.push(`${v.length} ${key}`);
    else if (isPendingValue(v)) bits.push(`${key} loading`);
  }
  return `${spec.name}${bits.length ? ` (${bits.join(", ")})` : ""}`;
}

/** A brushed Chart's range over its first two x values, as the view writes it. */
function brushVariant(props: Record<string, unknown>): { from: unknown; to: unknown; xs: unknown[] }[] {
  let xs: unknown[] = [];
  if (Array.isArray(props.values)) xs = Array.isArray(props.labels) ? props.labels : props.values.map((_, k) => k + 1);
  else if (Array.isArray(props.data)) {
    const rows = props.data.filter((r): r is Record<string, unknown> => !!r && typeof r === "object");
    const x = typeof props.x === "string" ? props.x : rows[0] ? Object.keys(rows[0])[0] : "x";
    xs = rows.map((r) => r[x]);
  }
  return xs.length > 1 ? [{ from: xs[0], to: xs[1], xs: xs.slice(0, 2) }] : [];
}

const optionValue = (o: unknown) => (typeof o === "object" && o ? ((o as { value?: unknown }).value ?? (o as { label?: unknown }).label) : o);

/** Each input's extremes, one variant per value, capped. */
function inputVariants(program: Program, rt: CardRuntime): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const visit = (nodes: Node[]) => {
    for (const n of nodes) {
      if (n.kind !== "element") continue;
      const spec = findComponent(n.name);
      const bind = n.attrs.find((a) => a.name === "bind");
      if (spec && bind?.value?.t === "lit" && typeof bind.value.v === "string") {
        const name = bind.value.v;
        const { props } = rt.props(n, rt.globals);
        switch (spec.name) {
          case "Slider":
          case "Stepper":
          case "Rating": {
            const min = Number(props.min ?? (spec.name === "Rating" ? 1 : 0));
            const max = Number(props.max ?? (spec.name === "Rating" ? 5 : spec.name === "Slider" ? 100 : min + 10));
            if (Number.isFinite(min)) out.push({ [name]: min });
            if (Number.isFinite(max)) out.push({ [name]: max });
            break;
          }
          case "Toggle":
            out.push({ [name]: true }, { [name]: false });
            break;
          case "Segmented":
          case "Select":
          case "Radio":
            if (Array.isArray(props.options)) for (const o of props.options.slice(0, 8)) out.push({ [name]: optionValue(o) });
            break;
          case "Checklist":
            out.push({ [name]: [] });
            if (Array.isArray(props.options)) out.push({ [name]: props.options.map(optionValue) });
            break;
          case "Input":
          case "TextArea":
            out.push({ [name]: "" });
            break;
          case "Chart":
            if (props.brush === true) out.push({ [name]: null }, ...brushVariant(props).map((v) => ({ [name]: v })));
            break;
          case "Board":
            out.push({ [name]: arrangement(normalizeKanban(props.items, props.columns).board) });
            break;
          case "Rank":
            // The order the person sets: none yet, as given, and reversed.
            if (Array.isArray(props.options)) {
              const values = props.options.slice(0, 20).map(optionValue);
              out.push({ [name]: [] }, { [name]: values }, { [name]: values.slice().reverse() });
            }
            break;
          case "Proposals":
            // None picked, and every item picked with a note on the first.
            if (Array.isArray(props.items)) {
              const ids = normalizeProposals(props.items).items.map((i) => i.id);
              out.push({ [name]: { picks: [], notes: {}, note: "" } }, { [name]: { picks: ids, notes: ids.length ? { [ids[0]]: "note" } : {}, note: "note" } });
            }
            break;
          case "MotionCurve":
            out.push({ [name]: null }, ...readCurves(props.curves).curves.map((c) => ({ [name]: answerFor(c) })));
            break;
          case "ColorInput":
            out.push({ [name]: "#000000" }, { [name]: "#ffffff" });
            break;
          case "DateInput":
            for (const k of ["min", "max"]) if (typeof props[k] === "string" && props[k]) out.push({ [name]: props[k] });
            break;
          case "Variants":
          case "Tabs": {
            // Each variant or tab the person can open, by the value (or label) its child carries.
            const key = spec.name === "Variants" ? "value" : "label";
            for (const child of n.children.filter((c): c is ElementNode => c.kind === "element").slice(0, 8)) {
              const v = rt.props(child, rt.globals).props[key];
              if (typeof v === "string" || typeof v === "number") out.push({ [name]: v });
            }
            break;
          }
          case "Table":
          case "DataGrid":
            // The selected or clicked row: none, then the first.
            out.push({ [name]: null });
            if (Array.isArray(props.rows) && props.rows[0] && typeof props.rows[0] === "object") out.push({ [name]: props.rows[0] });
            break;
          case "MarkUp":
            out.push({ [name]: [] });
            break;
          case "DocReview":
            out.push({ [name]: {} });
            break;
        }
      }
      visit(n.children);
    }
  };
  visit(program.nodes);
  return out.slice(0, 40);
}

export function formatReport(report: CheckReport): string {
  const lines: string[] = [];
  if (report.ok && report.issues.length === 0) lines.push("No problems found.");
  for (const i of report.issues) {
    lines.push(`${i.severity === "error" ? "Error" : "Warning"} at line ${i.line}:${i.col}: ${i.message}${i.when ? ` (when ${i.when})` : ""}`);
  }
  if (report.outline) lines.push("", "What the person will see:", report.outline);
  return lines.join("\n");
}
