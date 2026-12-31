// Sources: what an answer rests on, numbered, and the [1] marks in its text that point at them.
// Reads addresses, file paths, objects from search tools and reference lists. Age comes only from
// a date the data gives; a source is unreachable or outdated only when the data says so.

import { type Inline, type Obj, type When, field, fileRef, inline, isObj, lines, readWhen, textOf } from "./proof";

export type SourceFlag = "unreachable" | "outdated";

export interface Source {
  n: number;
  title: string;
  url?: string;
  file?: string;
  line?: number;
  endLine?: number;
  /** The site's name or host, or the file's path. */
  site?: string;
  author?: string;
  when?: When;
  /** The date as written, when it isn't one this reads. */
  dateText?: string;
  quote?: string;
  /** What this source backs, one entry per point. */
  supports: string[];
  flag?: SourceFlag;
  /** Why, in the data's words. */
  flagNote?: string;
}

export interface SourcesModel {
  sources: Source[];
  problems: string[];
}

function flagOf(o: Obj): Pick<Source, "flag" | "flagNote"> {
  const raw = field(o, "status", "state", "reachability");
  const said = textOf(raw)?.toLowerCase() ?? "";
  const note = textOf(field(o, "statusNote", "reason", "error"));
  const yes = (v: unknown) => v === true || /^(true|yes|1)$/i.test(textOf(v) ?? "");
  const no = (v: unknown) => v === false || /^(false|no|0)$/i.test(textOf(v) ?? "");
  const code = Number(raw);
  if (yes(o.unreachable) || yes(o.dead) || no(o.reachable) || no(o.ok) || /unreachable|dead|broken|not found|gone|offline|timed? ?out|paywall|blocked|\b(4|5)\d\d\b/.test(said)) return { flag: "unreachable", ...(note ? { flagNote: note } : code >= 400 ? { flagNote: `HTTP ${code}` } : {}) };
  if (yes(o.outdated) || yes(o.stale) || /outdated|stale|superseded|deprecated|obsolete|archived|old version/.test(said)) return { flag: "outdated", ...(note ? { flagNote: note } : {}) };
  return {};
}

const host = (url: string) => /^https?:\/\/(?:www\.)?([^/?#:]+)/i.exec(url)?.[1] ?? url;

export function normalizeSources(v: unknown): SourcesModel {
  const problems: string[] = [];
  const list = Array.isArray(v) ? v : isObj(v) ? (["sources", "items", "results", "references", "citations"].map((k) => v[k]).find(Array.isArray) as unknown[] | undefined) ?? (field(v, "title", "url", "file", "path") !== undefined ? [v] : Object.entries(v).map(([n, x]) => (isObj(x) ? { n, ...x } : { n, url: x }))) : undefined;
  if (!list) {
    if (v != null) problems.push("items takes a list of {title, url or file, date?, quote?, supports?}");
    return { sources: [], problems };
  }
  const sources: Source[] = [];
  const taken = new Set<number>();
  list.forEach((row, k) => {
    const o: Obj = isObj(row) ? row : { url: row };
    const link = textOf(field(o, "url", "href", "link", "uri", "source"));
    const path = textOf(field(o, "file", "path"));
    const url = link && /^https?:\/\//i.test(link) ? link : undefined;
    const file = path ? (fileRef(path) ?? { file: path }) : link && !url ? fileRef(link) : null;
    const given = textOf(field(o, "title", "name", "label", "heading"));
    const title = given ?? (url ? url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "") : file ? file.file.split("/").pop()! : link);
    if (!title) {
      problems.push(`source ${k + 1} has no title, url or file`);
      return;
    }
    const asked = Number(field(o, "n", "number", "id", "index"));
    let n = Number.isInteger(asked) && asked > 0 ? asked : sources.length + 1;
    if (taken.has(n)) {
      if (asked === n) problems.push(`two sources are numbered ${n}`);
      while (taken.has(n)) n++;
    }
    taken.add(n);
    const date = field(o, "date", "published", "publishedAt", "publishedDate", "updated", "updatedAt", "year", "at");
    const when = readWhen(date);
    const site = textOf(field(o, "site", "publisher", "domain", "siteName", "publication", "journal"));
    const author = lines(field(o, "author", "authors", "byline")).join(", ");
    const quote = textOf(field(o, "quote", "excerpt", "snippet", "passage", "highlight"));
    const range = file && !("line" in file) ? /^L?(\d+)(?:\s*[-\u2013]\s*L?(\d+))?$/.exec(textOf(field(o, "lines", "line")) ?? "") : null;
    sources.push({
      n,
      title,
      ...(url ? { url } : {}),
      ...(file ?? {}),
      ...(range ? { line: Number(range[1]), ...(range[2] ? { endLine: Number(range[2]) } : {}) } : {}),
      ...(site ? { site } : url ? { site: host(url) } : {}),
      ...(author ? { author } : {}),
      ...(when ? { when } : textOf(date) ? { dateText: textOf(date) } : {}),
      ...(quote ? { quote: quote.replace(/^["“]([\s\S]*)["”]$/, "$1") } : {}),
      supports: lines(field(o, "supports", "backs", "for", "claim", "claims", "note", "why")),
      ...flagOf(o),
    });
  });
  return { sources: sources.sort((a, b) => a.n - b.n), problems };
}

// ---------- the text that cites them ----------

export type Block = { kind: "p" | "h"; parts: Inline[] } | { kind: "ul" | "ol"; items: Inline[][] };

/** Paragraphs, headings and lists of short Markdown, with [1] marks as citations. */
export function citedText(text: string): Block[] {
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: "p", parts: inline(para.join(" "), true) });
    para = [];
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const item = /^(?:([-*•])|\d{1,3}[.)])\s+(.*)$/.exec(line);
    const head = /^#{1,6}\s+(.*)$/.exec(line);
    if (!line) flush();
    else if (head) {
      flush();
      out.push({ kind: "h", parts: inline(head[1], true) });
    } else if (item) {
      flush();
      const kind = item[1] ? "ul" : "ol";
      const last = out[out.length - 1];
      if (last?.kind === kind && "items" in last) last.items.push(inline(item[2], true));
      else out.push({ kind, items: [inline(item[2], true)] });
    } else para.push(line);
  }
  flush();
  return out;
}

function numbersIn(parts: Inline[]): number[] {
  return parts.flatMap((p) => (p.kind === "cite" ? p.numbers : p.kind === "strong" || p.kind === "em" ? numbersIn(p.parts) : []));
}

/** Every source number the text cites, once each. */
export function citedNumbers(text: string): number[] {
  return [...new Set(citedText(text).flatMap((b) => ("items" in b ? b.items.flatMap(numbersIn) : numbersIn(b.parts))))];
}

/** What is wrong with the sources and with the numbers the text uses. */
export function sourceProblems(items: unknown, text = ""): string[] {
  const { sources, problems } = normalizeSources(items);
  if (!sources.length) return problems;
  const have = new Set(sources.map((s) => s.n));
  const missing = citedNumbers(text).filter((n) => !have.has(n));
  if (missing.length) problems.push(`the text cites ${missing.map((n) => `[${n}]`).join(", ")}, and there is no source with ${missing.length === 1 ? "that number" : "those numbers"}`);
  return problems;
}
