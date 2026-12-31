// Parses a loaded file by its extension: JSON, JSON Lines, CSV and TSV become
// data; everything else (logs, XML reports, lcov, tsc output) stays text.

export type Parsed = { ok: true; value: unknown } | { ok: false; error: string };

export function parseDataFile(path: string, text: string): Parsed {
  const body = text.startsWith("﻿") ? text.slice(1) : text;
  const ext = /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
  let row = 0;
  try {
    switch (ext) {
      case "json":
      case "sarif":
        return { ok: true, value: JSON.parse(body) };
      case "jsonl":
      case "ndjson":
        return { ok: true, value: body.split("\n").flatMap((l, i) => ((row = i + 1), l.trim() ? [JSON.parse(l)] : [])) };
      case "csv":
        return { ok: true, value: delimited(body, ",") };
      case "tsv":
        return { ok: true, value: delimited(body, "\t") };
      default: {
        const t = body.trim();
        if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) {
          try {
            return { ok: true, value: JSON.parse(t) };
          } catch {
            // Not JSON after all: text.
          }
        }
        return { ok: true, value: body };
      }
    }
  } catch (cause) {
    return { ok: false, error: `${path} is not valid ${ext.toUpperCase()}${row ? `: line ${row} can't be read` : jsonBreak(body)}` };
  }
}

/**
 * Where a JSON text broke, as ": something is off at line 3, column 1", never what it holds: the
 * parser's own message quotes the text, which may be a secret, and often leaves out the line.
 */
export function jsonBreak(body: string): string {
  const at = jsonBreaksAt(body);
  if (at === null) return "";
  if (at >= body.trimEnd().length) return ": it ends too early";
  const before = body.slice(0, at).split("\n");
  return `: something is off at line ${before.length}, column ${before[before.length - 1].length + 1}`;
}

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const WORD = /true|false|null/y;
const ESCAPE = /\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})/y;

/** The index of the first character that makes a text not JSON (its length when it stops short), or null when it is JSON. */
export function jsonBreaksAt(s: string): number | null {
  const open: ("{" | "[")[] = [];
  let i = 0;
  // What may come next: a value, a value or the end of a list, a key, a key or the end of an object, or what follows a value.
  let want: "value" | "item" | "key" | "firstKey" | "next" = "value";
  const blank = () => {
    while (i < s.length && /\s|\uFEFF/.test(s[i])) i++;
  };
  const take = (re: RegExp) => {
    re.lastIndex = i;
    const m = re.exec(s);
    if (m) i += m[0].length;
    return m !== null;
  };
  const string = () => {
    for (i++; i < s.length; ) {
      const c = s.charCodeAt(i);
      if (c === 34) return i++, true;
      if (c < 32) return false;
      if (c !== 92) i++;
      else if (!take(ESCAPE)) return false;
    }
    return false;
  };
  for (;;) {
    blank();
    if (i >= s.length) return want === "next" && !open.length ? null : s.length;
    const c = s[i];
    if (want === "next") {
      const inside = open[open.length - 1];
      if (inside && c === ",") want = inside === "{" ? "key" : "value";
      else if (inside && c === (inside === "{" ? "}" : "]")) open.pop();
      else return i;
      i++;
    } else if (want === "key" || want === "firstKey") {
      if (c === "}" && want === "firstKey") {
        open.pop();
        want = "next";
        i++;
        continue;
      }
      if (c !== '"' || !string()) return i;
      blank();
      if (s[i] !== ":") return i;
      i++;
      want = "value";
    } else if (c === "]" && want === "item") {
      open.pop();
      want = "next";
      i++;
    } else if (c === "{" || c === "[") {
      open.push(c);
      want = c === "{" ? "firstKey" : "item";
      i++;
    } else {
      if (c === '"' ? !string() : !take(NUMBER) && !take(WORD)) return i;
      want = "next";
    }
  }
}

/** The line a piece of a text sits on, for a message that must not quote it. */
export const lineNumber = (text: string, line: string | null): number => (line ? Math.max(1, text.split("\n").findIndex((l) => l.trim() === line) + 1) : 1);

/** RFC 4180 CSV with quoted fields; numbers and booleans become values. */
export function delimited(text: string, sep: string): Record<string, unknown>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  // A field is built from whole slices of the text: `run` marks where the current plain run began.
  let field = "";
  let run = 0;
  let quoted = false;
  const sepCode = sep.charCodeAt(0);
  const n = text.length;
  for (let i = 0; i < n; i++) {
    if (quoted) {
      // Jump to the next quote: everything before it belongs to the field.
      const q = text.indexOf('"', i);
      if (q < 0) {
        i = n;
        break;
      }
      field += text.slice(run, q);
      if (text.charCodeAt(q + 1) === 34) {
        field += '"';
        i = q + 1;
      } else {
        quoted = false;
        i = q;
      }
      run = i + 1;
      continue;
    }
    const c = text.charCodeAt(i);
    if (c === 34) {
      field += text.slice(run, i);
      quoted = true;
      run = i + 1;
    } else if (c === sepCode) {
      row.push(field + text.slice(run, i));
      field = "";
      run = i + 1;
    } else if (c === 10 || c === 13) {
      row.push(field + text.slice(run, i));
      if (c === 13 && text.charCodeAt(i + 1) === 10) i++;
      rows.push(row);
      row = [];
      field = "";
      run = i + 1;
    }
  }
  field += text.slice(run);
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...rest] = rows.filter((r) => r.some((x) => x.trim() !== ""));
  if (!header) return [];
  // Header names are trimmed once, not once per row.
  const keys = header.map((h) => h.trim());
  if (keys.includes("__proto__")) return rest.map((r) => Object.fromEntries(keys.map((h, k) => [h, cell(r[k] ?? "")])));
  return rest.map((r) => {
    const o: Record<string, unknown> = {};
    for (let k = 0; k < keys.length; k++) o[keys[k]] = cell(r[k] ?? "");
    return o;
  });
}

function cell(v: string): unknown {
  const t = v.trim();
  if (t === "") return null;
  if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(t)) return Number(t);
  if (t === "true" || t === "false") return t === "true";
  return v;
}
