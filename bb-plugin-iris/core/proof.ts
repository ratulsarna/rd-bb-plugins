// What the "proof" components share: evidence read the many ways people write it (files with
// lines, links, quotes, commands), short text with inline Markdown and [1] citations, and dates
// with their age. Plain functions, no I/O; the views in chunks/proof/ only draw what these return.

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
export const textOf = (v: unknown): string | undefined => {
  if (typeof v === "string") return v.trim() || undefined;
  return typeof v === "number" || typeof v === "boolean" ? String(v) : undefined;
};
/** The first of these fields that has a value. Keys match in any case, with or without separators. */
export function field(o: Obj, ...names: string[]): unknown {
  for (const n of names) if (Object.hasOwn(o, n) && o[n] != null && o[n] !== "") return o[n];
  const fold = (k: string) => k.toLowerCase().replace(/[\s_-]+/g, "");
  const want = names.map(fold);
  let best = Infinity;
  let value: unknown;
  for (const k of Object.keys(o)) {
    const at = want.indexOf(fold(k));
    if (at >= 0 && at < best && o[k] != null && o[k] !== "") (best = at), (value = o[k]);
  }
  return value;
}
/** One string, a list of strings, or nothing, as a list of strings. */
export function lines(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap((x) => textOf(isObj(x) ? field(x, "text", "title", "label", "name") : x) ?? []);
  const t = textOf(v);
  if (!t) return [];
  // A bulleted string reads as its bullets.
  const rows = t.split("\n").map((l) => l.trim()).filter(Boolean);
  return rows.length > 1 && rows.every((l) => /^[-*•]\s+/.test(l)) ? rows.map((l) => l.replace(/^[-*•]\s+/, "")) : [t];
}

/** Rows of a pipe table ("a | b | c", with or without the outer pipes), keyed by its header; null when the text isn't one. */
export function pipeTable(s: string): Obj[] | null {
  const split = (l: string) => l.trim().replace(/\\\|/g, "\u0000").replace(/^\||\|$/g, "").split("|").map((c) => c.trim().replaceAll("\u0000", "|"));
  const rows = s.split("\n").filter((l) => l.includes("|")).map(split);
  if (rows.length < 2 || rows[0].length < 2) return null;
  const body = rows.slice(1).filter((r) => !r.every((c) => /^:?-*:?$/.test(c)));
  return body.map((r) => Object.fromEntries(rows[0].map((h, k) => [h.toLowerCase(), r[k] ?? ""])));
}

// ---------- evidence ----------

export interface Evidence {
  label?: string;
  file?: string;
  line?: number;
  /** The last line of a range. */
  endLine?: number;
  url?: string;
  quote?: string;
  command?: string;
  /** What the command printed. */
  output?: string;
  /** Plain words, inline Markdown allowed. */
  text?: string;
}

const TLD = /^[\w-]+(\.[\w-]+)*\.(com|org|net|io|dev|app|ai|co|edu|gov)(\/|$)/i;

/** "src/a.ts:12", "src/a.ts:12-20" or "src/a.ts#L12-L20" as a file and its lines; null for anything that isn't a path. */
export function fileRef(raw: string): { file: string; line?: number; endLine?: number } | null {
  const s = raw.trim();
  if (!s || /\s/.test(s) || /^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return null;
  const m = /^(.+?)(?::(\d+)(?:-(\d+)|:\d+)?|#L(\d+)(?:-L?(\d+))?)?$/.exec(s)!;
  const file = m[1];
  if (!/^[\w@.+()[\]$~/-]+$/.test(file) || TLD.test(file)) return null;
  const line = m[2] ?? m[4];
  const named = /[^/.][^/]*\.[a-z][a-z0-9]{0,9}$/i.test(file) || /(^|\/)\.[a-z][\w.-]*$/i.test(file) || /^(\$BB_THREAD_STORAGE\/|\.{0,2}\/|~\/)./.test(file);
  // "pass/fail" and "3.5" aren't files; "bin/run:12" is.
  if (!named && !(line && file.includes("/"))) return null;
  const end = m[3] ?? m[5];
  return { file, ...(line ? { line: Number(line) } : {}), ...(end && Number(end) > Number(line) ? { endLine: Number(end) } : {}) };
}

function readLines(v: unknown): { line?: number; endLine?: number } {
  if (Array.isArray(v)) return readLines(v.slice(0, 2).join("-"));
  const m = /^L?(\d+)(?:\s*[-\u2013]\s*L?(\d+))?$/.exec(textOf(v) ?? "");
  if (!m) return {};
  return { line: Number(m[1]), ...(m[2] && Number(m[2]) > Number(m[1]) ? { endLine: Number(m[2]) } : {}) };
}

const isUrl = (s: string) => /^https?:\/\/\S+$/i.test(s);

function evidenceString(raw: string): Evidence[] {
  const s = raw.trim();
  if (!s) return [];
  if (isUrl(s)) return [{ url: s }];
  const file = fileRef(s) ?? (/^`[^`]+`$/.test(s) ? fileRef(s.slice(1, -1)) : null);
  if (file) return [file];
  const link = /^\[([^\]\n]+)\]\(([^()\s]+)\)$/.exec(s);
  if (link) {
    const [to] = isUrl(link[2]) ? [{ url: link[2] }] : [fileRef(link[2])];
    if (to) return [{ label: link[1], ...to }];
  }
  if (/^\$\s+\S/.test(s)) {
    const [command, ...out] = s.slice(1).trim().split("\n");
    return [{ command: command.trim(), ...(out.join("\n").trim() ? { output: out.join("\n").trim() } : {}) }];
  }
  if (/^["“][\s\S]+["”]$/.test(s) && !/["“”]/.test(s.slice(1, -1))) return [{ quote: s.slice(1, -1) }];
  // "a.ts:1, https://..." names several pieces; a sentence with a comma stays one.
  const parts = s.split(/\s*[,;\n]\s*/).filter(Boolean);
  if (parts.length > 1 && parts.every((p) => isUrl(p) || fileRef(p))) return parts.flatMap(evidenceString);
  return [{ text: s }];
}

/** Evidence as people write it: a string, an object, or a list of either. */
export function readEvidence(v: unknown): Evidence[] {
  if (Array.isArray(v)) return v.flatMap(readEvidence);
  if (!isObj(v)) {
    const t = textOf(v);
    return t ? evidenceString(t) : [];
  }
  const out: Evidence = {};
  const at = textOf(field(v, "file", "path", "url", "href", "link", "source", "src"));
  if (at) {
    if (isUrl(at)) out.url = at;
    else {
      const f = fileRef(at);
      Object.assign(out, f ?? (v.file != null || v.path != null ? { file: at } : { label: at }));
    }
  }
  if (out.file) Object.assign(out, readLines(field(v, "lines", "line", "startLine")));
  const end = Number(field(v, "endLine"));
  if (out.line && end > out.line) out.endLine = end;
  const quote = textOf(field(v, "quote", "excerpt", "snippet"));
  if (quote) out.quote = quote.replace(/^["“]([\s\S]*)["”]$/, "$1");
  const command = textOf(field(v, "command", "cmd", "run"));
  if (command) out.command = command.replace(/^\$\s+/, "");
  const output = textOf(field(v, "output", "result", "stdout"));
  if (output) out.output = output;
  const label = textOf(field(v, "label", "title", "name"));
  if (label) out.label = label;
  const note = textOf(field(v, "note", "text", "detail"));
  if (note) out.text = note;
  return Object.keys(out).length ? [out] : [];
}

/** "src/a.ts:12-20", or the address without its scheme. */
export function evidenceLabel(e: Evidence): string {
  if (e.label) return e.label;
  if (e.file) return `${e.file.replace(/^\$BB_THREAD_STORAGE\//, "")}${e.line ? `:${e.line}${e.endLine ? `-${e.endLine}` : ""}` : ""}`;
  return (e.url ?? "").replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
}

// ---------- short text ----------

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong"; parts: Inline[] }
  | { kind: "em"; parts: Inline[] }
  | { kind: "link"; text: string; url?: string; file?: string; line?: number }
  /** Source numbers, written [1], [1, 3] or [2-4]. */
  | { kind: "cite"; numbers: number[] };

// Italic's opening mark captures the character before it (no lookbehind: older WebKit can't parse it).
const TOKEN = /\*\*([^*\n]+)\*\*|`([^`\n]+)`|\[([^\]\n]{1,200})\]\(([^()\s]{1,2000})\)|\[(\d{1,3}(?:\s*[,;\u2013-]\s*\d{1,3})*)\]|(^|[^\w*])\*([^*\s][^*\n]*?)\*(?![\w*])|(^|[^\w_])_([^_\s][^_\n]*?)_(?![\w_])/g;

function citeNumbers(s: string): number[] {
  const out: number[] = [];
  for (const part of s.split(/\s*[,;]\s*/)) {
    const [a, b] = part.split(/\s*[\u2013-]\s*/).map(Number);
    for (let n = a; n <= Math.min(b ?? a, a + 30); n++) if (!out.includes(n)) out.push(n);
  }
  return out;
}

/** Splits text into plain runs, Markdown spans and, with cites, source numbers. Never builds HTML; only https links and file paths become links. */
export function inline(text: string, cites = false): Inline[] {
  const out: Inline[] = [];
  const plain = (s: string) => {
    if (!s) return;
    const last = out[out.length - 1];
    if (last?.kind === "text") last.text += s;
    else out.push({ kind: "text", text: s });
  };
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    const lead = m[6] ?? m[8] ?? "";
    const at = m.index + lead.length;
    plain(text.slice(last, at));
    last = m.index + m[0].length;
    if (m[1] !== undefined) out.push({ kind: "strong", parts: inline(m[1], cites) });
    else if (m[2] !== undefined) out.push({ kind: "code", text: m[2] });
    else if (m[3] !== undefined) {
      const file = fileRef(m[4]);
      if (/^https:\/\//i.test(m[4])) out.push({ kind: "link", text: m[3], url: m[4] });
      else if (file) out.push({ kind: "link", text: m[3], file: file.file, ...(file.line ? { line: file.line } : {}) });
      else plain(m[0]);
    } else if (m[5] !== undefined) {
      if (cites) out.push({ kind: "cite", numbers: citeNumbers(m[5]) });
      else plain(m[0]);
    } else out.push({ kind: "em", parts: inline(m[7] ?? m[9], cites) });
  }
  plain(text.slice(last));
  return out;
}

// ---------- dates ----------

export interface When {
  at: number;
  /** How exact the date was given. */
  exact: "year" | "month" | "day" | "time";
}

/** A date as sources give it: "2024", "2024-03", "2024-03-18", an ISO time, "18 Mar 2024", or epoch seconds or milliseconds. */
export function readWhen(v: unknown): When | null {
  if (typeof v === "number") {
    if (Number.isInteger(v) && v >= 1500 && v <= 2200) return { at: Date.UTC(v, 0, 1), exact: "year" };
    return Number.isFinite(v) && v > 1e8 ? { at: v < 1e11 ? v * 1000 : v, exact: "time" } : null;
  }
  const s = textOf(v);
  if (!s) return null;
  const m = /^(\d{4})(?:[-/](\d{1,2})(?:[-/](\d{1,2}))?)?$/.exec(s);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2] ?? 1), Number(m[3] ?? 1)];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return { at: Date.UTC(y, mo - 1, d), exact: m[3] ? "day" : m[2] ? "month" : "year" };
  }
  if (!/\d/.test(s) || !/[a-z]{3}|^\d{4}-\d\d-\d\d[T ]/i.test(s)) return null;
  const at = Date.parse(s);
  if (Number.isNaN(at)) return null;
  if (/\d:\d\d/.test(s)) return { at, exact: "time" };
  // Words such as "18 Mar 2024" parse as local midnight: keep the calendar day they name.
  const d = new Date(at);
  return { at: Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()), exact: "day" };
}

const DAY = 86_400_000;
const dateParts: Record<Exclude<When["exact"], "time">, Intl.DateTimeFormat> = {
  year: new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: "UTC" }),
  month: new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", timeZone: "UTC" }),
  day: new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }),
};
const localDay = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric" });

/** "Mar 18, 2024", "Mar 2024" or "2024", as exact as it was given. */
export function whenLabel(w: When): string {
  return (w.exact === "time" ? localDay : dateParts[w.exact]).format(w.at);
}

/** "today", "12 days ago", "5 months ago", "3 years ago"; null for a date still to come. */
export function ageLabel(w: When, now: number): string | null {
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  const then = new Date(w.at);
  const today = new Date(now);
  if (w.exact === "year") {
    const y = today.getUTCFullYear() - then.getUTCFullYear();
    return y < 0 ? null : y ? plural(y, "year") : "this year";
  }
  const months = (today.getUTCFullYear() - then.getUTCFullYear()) * 12 + today.getUTCMonth() - then.getUTCMonth() - (w.exact !== "month" && today.getUTCDate() < then.getUTCDate() ? 1 : 0);
  if (w.exact === "month" && months < 1) return months < 0 ? null : "this month";
  const days = Math.floor((now - w.at) / DAY);
  if (days < 0) return null;
  if (w.exact !== "month" && days < 45) return days === 0 ? "today" : days === 1 ? "yesterday" : plural(days, "day");
  return months < 24 ? plural(Math.max(1, months), "month") : plural(Math.floor(months / 12), "year");
}
