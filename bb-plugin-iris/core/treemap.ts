// Treemap: sizes as nested boxes. Reads nested {name, size, children}, flat path rows, du output and
// an esbuild metafile into one tree, and lays a level of it out as squarish boxes.
import { jsonBreak, lineNumber } from "./data";
import { toText } from "./evaluate";

export interface SizeNode {
  name: string;
  /** The path from the top, which is also what a selection holds. */
  path: string;
  size: number;
  /** Largest first. */
  children: SizeNode[];
  group?: string;
  /** Change in size since before, signed. */
  change?: number;
  note?: string;
  /** What a folder holds beyond the entries listed in it; not a thing of its own. */
  rest?: boolean;
}

export interface SizeModel {
  root: SizeNode | null;
  /** What the sizes are when the input says: files are bytes. */
  bytes: boolean;
  count: number;
  /** Category names in order, when the data has them and no changes. */
  groups: string[];
  /** Whether color says how much each box grew or shrank. */
  changes: boolean;
  problems: string[];
}

export const MAX_SIZE_ROWS = 50_000;
const MAX_DEPTH = 40;

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const NAME = ["name", "path", "file", "label", "id", "key", "title"];
const SIZE = ["size", "bytes", "value", "total", "weight", "count", "parsedSize", "statSize"];
const KIDS = ["children", "items", "files", "groups", "nodes"];

function pick(o: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) if (o[k] != null && o[k] !== "") return o[k];
  return undefined;
}

const UNITS = ["B", "K", "M", "G", "T", "P", "E"];

/** Commas group thousands ("1,234,567"); a lone one that doesn't is a decimal comma, as du prints "1,5G" in many places. */
function readNumber(s: string): number | null {
  if (!s.includes(",") || /^[+-]?[1-9]\d{0,2}(?:,\d{2,3})*,\d{3}(?:\.\d+)?$/.test(s)) return Number(s.replace(/,/g, ""));
  return /^[+-]?\d+,\d+$/.test(s) ? Number(s.replace(",", ".")) : null;
}

/**
 * "1.5G", "340 MB", "12K" or a number as bytes. A unit counts in thousands, as bb shows sizes, so a
 * card says the same "38 GB" as the text it came from; KiB, MiB and GiB count in 1024s. Null when it
 * is not a size.
 */
export function readBytes(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const m = /^\s*([+-]?\d[\d,]*(?:\.\d+)?|[+-]?\.\d+)\s*(?:([KMGTPE])?(i)?B?|bytes?)\s*$/i.exec(toText(v));
  const n = m && readNumber(m[1]);
  if (!m || n === null) return null;
  return n * (m[3] ? 1024 : 1000) ** Math.max(0, UNITS.indexOf((m[2] ?? "B").toUpperCase()));
}

interface Raw {
  /** The next number for a name that comes again. */
  twins?: Map<string, number>;
  name: string;
  size: number | null;
  children: Map<string, Raw>;
  group?: string;
  change?: number;
  note?: string;
}

const blank = (name: string): Raw => ({ name, size: null, children: new Map() });

/** Puts a sized path in the tree, making the folders on the way. */
function place(root: Raw, path: string, size: number, extra: Partial<Raw> = {}) {
  const parts = path.replace(/\\/g, "/").split("/").filter((p) => p !== "" && p !== ".");
  // An absolute path stays one: a selection hands these paths back.
  if (parts.length && /^[\\/]/.test(path)) parts[0] = `/${parts[0]}`;
  let at = root;
  for (const p of parts.slice(0, MAX_DEPTH)) {
    let next = at.children.get(p);
    if (!next) at.children.set(p, (next = blank(p)));
    at = next;
  }
  at.size = (at.size ?? 0) + size;
  if (extra.group) at.group = extra.group;
  if (extra.change != null) at.change = (at.change ?? 0) + extra.change;
  if (extra.note) at.note = extra.note;
}

/**
 * The tree with totals. A folder's own size counts everything under it (as du says it); where that
 * is more than its entries add up to by over `slack` of it, the difference shows as a box of its own.
 */
function settle(raw: Raw, path: string, depth: number, tally: { n: number }, slack = 0.0005): SizeNode {
  tally.n++;
  const children = depth < MAX_DEPTH ? [...raw.children.values()].map((c) => settle(c, path ? `${path}/${c.name}` : c.name, depth + 1, tally, slack)) : [];
  const sum = children.reduce((s, c) => s + c.size, 0);
  const size = Math.max(raw.size ?? 0, sum);
  const left = size - sum;
  if (children.length && left > size * slack && left > 0) children.push({ name: "everything else", path: path ? `${path}/*` : "*", size: left, children: [], rest: true });
  children.sort((a, b) => b.size - a.size || a.name.localeCompare(b.name));
  const changed = children.filter((c) => c.change != null);
  const change = raw.change ?? (changed.length ? changed.reduce((s, c) => s + (c.change ?? 0), 0) : undefined);
  return { name: raw.name, path, size, children, ...(raw.group ? { group: raw.group } : {}), ...(change != null ? { change } : {}), ...(raw.note ? { note: raw.note } : {}) };
}

/** Text lines of `du`: a size, white space, a path. Sizes without a letter are 1 KB blocks, as du -k prints. */
function readDu(text: string): { root: Raw; rows: number; bad: string | null; human: boolean } {
  const root = blank("");
  const rows: { size: string; path: string }[] = [];
  let bad: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = /^\s*([\d.,]+\s?[KMGTPE]?i?B?)\s+(\S.*?)\s*$/i.exec(line);
    if (!m || readBytes(m[1]) === null) {
      // du prints what it could not open on stderr, which often lands in the same text.
      if (!/^du: /.test(line)) bad ??= line.trim();
      continue;
    }
    rows.push({ size: m[1], path: m[2] });
  }
  const human = rows.some((r) => /[KMGTPEB]/i.test(r.size));
  for (const r of rows.slice(0, MAX_SIZE_ROWS)) {
    const n = (readBytes(r.size) ?? 0) * (human ? 1 : 1024);
    if (/^\.?\/?$/.test(r.path) || (r.path === "total" && rows.length > 1)) root.size = Math.max(root.size ?? 0, n);
    else place(root, r.path, n);
  }
  return { root, rows: rows.length, bad, human };
}

/** An esbuild metafile: what went into each output, by the bytes it takes there. */
function readMetafile(outputs: Record<string, unknown>): { root: Raw; rows: number } {
  const root = blank("");
  const files = Object.entries(outputs).filter(([name, o]) => rec(o) && !/\.map$/.test(name));
  let rows = 0;
  for (const [name, o] of files) {
    const out = rec(o)!;
    const at = files.length === 1 ? root : blank(name.split("/").pop() ?? name);
    if (at !== root) {
      // Two outputs can share a file name in different folders.
      if (root.children.has(at.name)) at.name = name;
      root.children.set(at.name, at);
    }
    at.size = readBytes(out.bytes);
    for (const [input, i] of Object.entries(rec(out.inputs) ?? {})) {
      const n = readBytes(rec(i)?.bytesInOutput);
      if (!n) continue;
      if (++rows <= MAX_SIZE_ROWS) place(at, input.replace(/^(\.\.\/)+/, ""), n);
    }
    rows++;
  }
  return { root, rows };
}

/** Adds a child under its name, or "name (2)" when there is one already: nothing is written over. */
function adopt(parent: Raw, child: Raw) {
  const name = child.name || "unnamed";
  child.name = name;
  parent.twins ??= new Map();
  for (let n = parent.twins.get(name) ?? 2; parent.children.has(child.name); n++) {
    child.name = `${name} (${n})`;
    parent.twins.set(name, n + 1);
  }
  parent.children.set(child.name, child);
}

/** One nested item with its children, sizes and marks. */
function readNested(o: Record<string, unknown>, tally: { rows: number; bad: string[] }, depth = 0): Raw | null {
  const name = toText(pick(o, NAME)).trim();
  const kids = pick(o, KIDS);
  const sizeIn = pick(o, SIZE);
  const size = sizeIn === undefined ? null : readBytes(sizeIn);
  if (sizeIn !== undefined && (size === null || size < 0)) tally.bad.push(`the size of "${name || "an item"}" is not a number or a size like "12 MB": ${toText(sizeIn).slice(0, 40)}`);
  if (++tally.rows > MAX_SIZE_ROWS) return null;
  const raw = blank(name);
  raw.size = size !== null && size >= 0 ? size : null;
  readMarks(o, raw);
  for (const c of depth < MAX_DEPTH && Array.isArray(kids) ? kids : []) {
    const child = rec(c) && readNested(rec(c)!, tally, depth + 1);
    if (!child) continue;
    adopt(raw, child);
  }
  return raw;
}

function readMarks(o: Record<string, unknown>, raw: Partial<Raw>) {
  const group = pick(o, ["group", "category", "kind", "type"]);
  if (group !== undefined) raw.group = toText(group);
  const before = o.before == null ? null : readBytes(o.before);
  const change = o.change == null ? (o.delta == null ? null : readBytes(o.delta)) : readBytes(o.change);
  const size = readBytes(pick(o, SIZE));
  if (change !== null) raw.change = change;
  else if (before !== null && size !== null) raw.change = size - before;
  const note = pick(o, ["note", "detail"]);
  if (note !== undefined) raw.note = toText(note);
}

export function normalizeSizes(input: unknown): SizeModel {
  const out: SizeModel = { root: null, bytes: true, count: 0, groups: [], changes: false, problems: [] };
  const fail = (why: string): SizeModel => ({ ...out, problems: [why] });
  let data = input;
  let raw: Raw | null = null;
  let rows = 0;
  let rounded = false;
  if (typeof data === "string") {
    const t = data.trim();
    if (/^[[{]/.test(t)) {
      try {
        data = JSON.parse(t);
      } catch {
        return fail(`the JSON does not parse${jsonBreak(input as string)}`);
      }
    } else {
      const du = readDu(t);
      if (!du.rows) return fail(t ? `line ${lineNumber(input as string, du.bad)} is not du output (a size, then a path)` : "there are no sizes yet");
      raw = du.root;
      rounded = du.human;
      rows = du.rows;
    }
  }
  const tally = { rows: 0, bad: [] as string[] };
  if (!raw) {
    const o = rec(data);
    if (o && rec(o.outputs) && (rec(o.inputs) || Object.values(rec(o.outputs)!).some((x) => rec(rec(x)?.inputs)))) {
      const m = readMetafile(rec(o.outputs)!);
      raw = m.root;
      rows = m.rows;
    } else if (Array.isArray(data)) {
      raw = blank("");
      const nested = new Set<string>();
      for (const item of data) {
        const x = rec(item);
        // [path, size] pairs, as Object.entries gives them.
        if (Array.isArray(item) && item.length >= 2) {
          const n = readBytes(item[1]);
          if (n === null) tally.bad.push(`"${toText(item[0]).slice(0, 40)}" has no size`);
          else if (++tally.rows <= MAX_SIZE_ROWS) place(raw, toText(item[0]), n);
        } else if (x && Array.isArray(pick(x, KIDS))) {
          const child = readNested(x, tally);
          if (child) {
            adopt(raw, child);
            nested.add(child.name);
          }
        } else if (x) {
          const path = toText(pick(x, ["path", ...NAME])).trim();
          const n = readBytes(pick(x, SIZE));
          if (!path) tally.bad.push("a row has no name or path");
          else if (n === null || n < 0) tally.bad.push(`"${path.slice(0, 60)}" has no size`);
          else if (++tally.rows <= MAX_SIZE_ROWS) {
            const marks: Partial<Raw> = {};
            readMarks(x, marks);
            // Beside a nested item of that name it is another item, not that folder's total.
            if (nested.has(path)) adopt(raw, { ...blank(path), ...marks, size: n });
            else place(raw, path, n, marks);
          }
        }
      }
      rows = tally.rows;
    } else if (o && (Array.isArray(pick(o, KIDS)) || pick(o, SIZE) !== undefined)) {
      raw = readNested(o, tally);
      rows = tally.rows;
    } else if (o && Object.keys(o).length && Object.values(o).every((v) => readBytes(v) !== null)) {
      // {path: size}
      raw = blank("");
      for (const [path, v] of Object.entries(o).slice(0, MAX_SIZE_ROWS)) place(raw, path, readBytes(v)!);
      rows = Object.keys(o).length;
    } else if (o || data != null) return fail("sizes is {name, size, children}, rows of {path, size}, du output or an esbuild metafile");
    else return fail("there are no sizes yet");
  }
  if (!raw) return fail("there are no sizes yet");
  const count = { n: 0 };
  // du -h rounds every size to two digits, so a small difference there is only rounding.
  let root = settle(raw, "", 0, count, rounded ? 0.06 : undefined);
  // A long shared prefix (/Users/me/Library) is one step, not four boxes inside each other. The
  // paths stay whole.
  while (root.children.length === 1 && root.children[0].children.length && !root.children[0].rest && Math.abs(root.children[0].size - root.size) < 1) {
    const only = root.children[0];
    root = { ...only, name: root.name ? `${root.name}/${only.name}` : only.name };
  }
  out.root = root.size > 0 ? root : null;
  out.count = count.n;
  out.problems.push(...tally.bad.slice(0, 5));
  if (!out.root) out.problems.push(rows ? "every size is 0" : "there are no sizes yet");
  if (rows > MAX_SIZE_ROWS) out.problems.push(`showing the first ${MAX_SIZE_ROWS.toLocaleString("en-US")} of ${rows.toLocaleString("en-US")} rows`);
  const groups = new Map<string, number>();
  walk(root, (n) => {
    if (n.change != null) out.changes = true;
    if (n.group) groups.set(n.group, (groups.get(n.group) ?? 0) + n.size);
  });
  out.groups = out.changes ? [] : [...groups].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  return out;
}

export function walk(node: SizeNode, visit: (n: SizeNode) => void) {
  const stack = [node];
  for (let n = stack.pop(); n; n = stack.pop()) {
    visit(n);
    stack.push(...n.children);
  }
}

/** A folder that holds one folder and nothing else is a step without a choice: this passes through to where one starts. */
export function through(n: SizeNode): { node: SizeNode; name: string } {
  let node = n;
  let name = n.name;
  while (node.children.length === 1 && node.children[0].children.length) {
    node = node.children[0];
    name += `/${node.name}`;
  }
  return { node, name };
}

/** The nodes from the top to a path; just the top when the path is gone (new data). */
export function trailTo(root: SizeNode, path: string): SizeNode[] {
  const out = [root];
  while (out[out.length - 1].path !== path) {
    const next = out[out.length - 1].children.find((c) => c.path === path || path.startsWith(`${c.path}/`));
    if (!next) return path === root.path ? out : [root];
    out.push(next);
  }
  return out;
}

export interface Box {
  node: SizeNode;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Squarified layout (Bruls, Huizing, van Wijk): each box's area is its share, kept as square as the row allows. */
export function squarify(nodes: SizeNode[], x: number, y: number, w: number, h: number): Box[] {
  const items = nodes.filter((n) => n.size > 0);
  const total = items.reduce((s, n) => s + n.size, 0);
  const out: Box[] = [];
  if (!total || w <= 0 || h <= 0) return out;
  const scale = (w * h) / total;
  let k = 0;
  while (k < items.length && w > 0 && h > 0) {
    const side = Math.min(w, h);
    let sum = 0;
    let end = k;
    let worst = Infinity;
    const first = items[k].size * scale;
    // Items come largest first, so the row's extremes are its first item and the newest one.
    while (end < items.length) {
      const a = items[end].size * scale;
      const s = sum + a;
      const ratio = Math.max((side * side * first) / (s * s), (s * s) / (side * side * a));
      if (ratio > worst) break;
      worst = ratio;
      sum = s;
      end++;
    }
    const thick = Math.min(sum / side, w >= h ? w : h);
    let at = 0;
    for (let i = k; i < end; i++) {
      const len = ((items[i].size * scale) / sum) * side;
      out.push(w >= h ? { node: items[i], x, y: y + at, w: thick, h: len } : { node: items[i], x: x + at, y, w: len, h: thick });
      at += len;
    }
    if (w >= h) {
      x += thick;
      w -= thick;
    } else {
      y += thick;
      h -= thick;
    }
    k = end;
  }
  return out;
}

/** The entries worth a box of their own in this much room, and one box for the many small ones left. */
export function drawable(node: SizeNode, area: number, minArea: number, max: number): SizeNode[] {
  if (!node.size) return [];
  const keep: SizeNode[] = [];
  let k = 0;
  for (; k < node.children.length && k < max; k++) {
    if ((node.children[k].size / node.size) * area < minArea) break;
    keep.push(node.children[k]);
  }
  const small = node.children.slice(k).filter((c) => c.size > 0);
  if (small.length === 1) keep.push(small[0]);
  else if (small.length) keep.push({ name: `${small.length.toLocaleString("en-US")} smaller`, path: `${node.path}/*small`, size: small.reduce((s, c) => s + c.size, 0), children: [], rest: true });
  return keep;
}

/** The name in lines that fit the box, broken only at a separator; null when it does not fit whole. */
export function fitLabel(name: string, width: number, lines: number, measure: (s: string) => number): string[] | null {
  if (lines < 1 || width < 12) return null;
  if (measure(name) <= width) return [name];
  const parts = name.split(/(?<=[-_./\s@])/);
  const out: string[] = [];
  let line = "";
  for (const p of parts) {
    if (measure((line + p).trimEnd()) <= width) line += p;
    else {
      if (!line || measure(p.trimEnd()) > width) return null;
      out.push(line.trimEnd());
      line = p;
    }
  }
  out.push(line.trimEnd());
  return out.length <= lines ? out : null;
}

// ---------- choosing ----------

const under = (path: string, folder: string) => path.startsWith(`${folder}/`);

/** Whether a path is chosen, itself or through a folder above it. */
export function chosenState(chosen: readonly string[], path: string): "yes" | "inside" | "some" | "no" {
  if (chosen.includes(path)) return "yes";
  if (chosen.some((c) => under(path, c))) return "inside";
  return chosen.some((c) => under(c, path)) ? "some" : "no";
}

/** Choosing a folder replaces anything chosen inside it, so nothing counts twice. */
export function toggleChosen(chosen: readonly string[], path: string): string[] {
  if (chosen.includes(path)) return chosen.filter((c) => c !== path);
  if (chosen.some((c) => under(path, c))) return [...chosen];
  return [...chosen.filter((c) => !under(c, path)), path];
}

/** The chosen paths that still exist, and their total. */
export function chosenTotal(root: SizeNode, chosen: readonly string[]): { paths: string[]; size: number } {
  const want = new Set(chosen);
  const paths: string[] = [];
  let size = 0;
  const visit = (n: SizeNode) => {
    if (want.has(n.path) && n !== root) {
      paths.push(n.path);
      size += n.size;
      return;
    }
    n.children.forEach(visit);
  };
  visit(root);
  return { paths, size };
}

export function readChosen(v: unknown): string[] {
  return Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string"))] : [];
}
