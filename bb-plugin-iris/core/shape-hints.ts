// A Table or Gallery whose data has the shape of a more specific component: before and after values
// (Delta), checks with results (Acceptance), review notes (Findings), colors (Swatches, Variants),
// screenshots by device or theme (Screens), before and after shots (Compare, CompareGrid). Each hint
// names the component and a rewrite built from the card's own column names. Warnings only: a Table
// is never wrong, just often not the best card.

import { wrapsColumn } from "./table-layout";

type Col = { key: string; words: string[] };

const IMAGE = /\.(png|jpe?g|gif|webp|svg|avif)$/i;
const COLOR = /^(#[0-9a-f]{3,8}|rgba?\(|hsla?\(|oklch\(|var\(--)/i;
/** Words that name issue, PR or ticket numbers: a column of "#328" there is never a color. */
const NUMBER_COL = new Set(["pr", "prs", "pull", "issue", "issues", "ticket", "tickets", "number", "num", "no", "id", "ref", "bug", "mr"]);
/**
 * A CSS color, not an issue or PR number: "#328" and "#1204" are numbers. Digits alone read as a
 * color only as a full six- or eight-digit hex, or three or four of one digit ("#333", "#0000").
 */
export function isColorValue(v: string): boolean {
  const t = v.trim();
  if (!COLOR.test(t)) return false;
  const hex = /^#([0-9a-f]+)$/i.exec(t)?.[1];
  if (!hex || /[a-f]/i.test(hex)) return true;
  return hex.length === 6 || hex.length === 8 || /^(\d)\1{2,3}$/.test(hex);
}

const BEFORE = new Set(["before", "old", "was", "baseline", "previous", "prev"]);
const AFTER = new Set(["after", "new", "now"]);
const CHECK = new Set(["check", "criterion", "criteria", "requirement", "requirements", "acceptance", "claim"]);
const RESULT = new Set(["result", "outcome", "verdict", "pass", "passed"]);
/** A status column counts as a result only when its values read as pass or fail. */
const STATUS = new Set(["status", "state"]);
const PASS_FAIL = /^(pass(ed)?|fail(ed)?|ok|blocked|untested|claimed|yes|no|done|missing)$/i;
const BASIS = new Set(["basis", "evidence", "proof", "how", "source", "note", "notes"]);
const SEVERITY = new Set(["severity", "sev"]);
/** Priority or impact reads as a severity only beside a file or location column. */
const LOOSE_SEVERITY = new Set(["priority", "impact"]);
const WHERE = new Set(["where", "file", "location", "path", "line", "place"]);
const WHAT = new Set(["what", "issue", "finding", "problem", "bug"]);
const COLOR_COL = new Set(["color", "colour", "hex", "background", "bg", "accent", "foreground", "fg", "swatch", "tint"]);
const OPTION_COL = new Set(["palette", "option", "direction", "variant", "scheme", "concept"]);
/** Words in a caption or file name that mark a device, theme or locale column. */
const DEVICE = /\b(iphone|ipad|mac|macos|ios|android|desktop|phone|mobile|tablet|light|dark|high contrast|rtl|ltr|portrait|landscape)\b/gi;
const BEFORE_AFTER = /\b(before|after|baseline)\b/i;

function columns(props: Record<string, unknown>): Col[] {
  const out: Col[] = [];
  const add = (key: string, label?: string) => {
    const words = `${key} ${label ?? ""}`
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    out.push({ key, words });
  };
  if (Array.isArray(props.columns) && props.columns.length) {
    for (const c of props.columns) {
      if (typeof c === "string") add(c);
      else if (c && typeof c === "object" && typeof (c as { key?: unknown }).key === "string") add((c as { key: string }).key, typeof (c as { label?: unknown }).label === "string" ? (c as { label: string }).label : undefined);
    }
    return out;
  }
  const first = Array.isArray(props.rows) ? props.rows.find((r) => r && typeof r === "object" && !Array.isArray(r)) : null;
  if (first) for (const k of Object.keys(first as object)) add(k);
  return out;
}

const find = (cols: Col[], set: Set<string>, not?: Col[]) => cols.find((c) => !not?.includes(c) && c.words.some((w) => set.has(w)));
const field = (key: string) => (/^[A-Za-z_$][\w$]*$/.test(key) ? `r.${key}` : `r[${JSON.stringify(key)}]`);
const rowsOf = (props: Record<string, unknown>) => (Array.isArray(props.rows) ? props.rows.filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && !Array.isArray(r)) : []);
const mostly = (values: unknown[], test: (v: string) => boolean) => values.length > 0 && values.filter((v) => typeof v === "string" && test(v.trim())).length >= Math.ceil(values.length / 2);

function tableHint(props: Record<string, unknown>): string | null {
  const cols = columns(props);
  if (cols.length < 2) return null;
  const rows = rowsOf(props);
  const values = (c: Col) => rows.slice(0, 20).map((r) => r[c.key]);
  const label = (except: Col[]) => cols.find((c) => !except.includes(c));
  const names = cols.map((c) => c.key).join(", ");

  const before = find(cols, BEFORE);
  const after = before ? find(cols, AFTER, [before]) : undefined;
  if (before && after) {
    if (mostly(values(before), (v) => IMAGE.test(v))) {
      const lab = label([before, after]);
      return `holds before and after screenshots (${names}): <CompareGrid pairs={rows.map((r) => ({ ref: ${field(before.key)}, cand: ${field(after.key)}${lab ? `, label: ${field(lab.key)}` : ""} }))} /> shows each pair with its changed pixels, and <Compare images={[before, after]} /> one pair with a wipe.`;
    }
    const lab = label([before, after]);
    return `reads as before and after (${names}): <Delta rows={rows.map((r) => ({ label: ${lab ? field(lab.key) : '"?"'}, before: ${field(before.key)}, after: ${field(after.key)} }))} /> adds each change and its percent; give better="up" or "down" (per row or for all) when you know which way is good, and it tallies better and worse.`;
  }

  const strict = find(cols, SEVERITY);
  const sev = strict ?? find(cols, LOOSE_SEVERITY);
  const where = find(cols, WHERE, sev ? [sev] : []);
  const what = find(cols, WHAT, [sev, where].filter(Boolean) as Col[]);
  if (sev && (strict ? where || what : where)) {
    const parts = [`severity: ${field(sev.key)}`, what ? `title: ${field(what.key)}` : "", where ? `file: ${field(where.key)}` : ""].filter(Boolean).join(", ");
    return `reads as review findings (${names}): <Findings items={rows.map((r) => ({ ${parts} }))} /> groups them by severity, with file, line and fix.`;
  }

  const crit = find(cols, CHECK);
  const status = crit ? find(cols, STATUS, [crit]) : undefined;
  const result = crit ? (find(cols, RESULT, [crit]) ?? (status && mostly(values(status), (v) => PASS_FAIL.test(v)) ? status : undefined)) : undefined;
  if (crit && result) {
    const basis = find(cols, BASIS, [crit, result]);
    return `reads as acceptance checks (${names}): <Acceptance criteria={rows.map((r) => ({ name: ${field(crit.key)}, status: ${field(result.key)}${basis ? `, note: ${field(basis.key)}` : ""} }))} /> gives the verdict, with status passed, failed, blocked, untested or claimed.`;
  }

  const colorCols = cols.filter((c) => !c.words.some((w) => NUMBER_COL.has(w)) && (c.words.some((w) => COLOR_COL.has(w)) || mostly(values(c), isColorValue)));
  if (colorCols.length >= 2 || (colorCols.length === 1 && mostly(values(colorCols[0]), isColorValue))) {
    const option = find(cols, OPTION_COL, colorCols);
    if (option && rows.length > 1)
      return `holds color options (${names}): to choose one, <Variants bind="pick"> with a <Variant value={...} label={...} colors={[...]}> per ${option.key}, each holding <Swatches>; to show contrast, <Swatches colors={[...]} backgrounds={[...]} />. iris_examples(["Recipes"]) has a Variants picker.`;
    return `holds colors (${names}): <Swatches colors={[{ name, value }]} backgrounds={[{ name, value }]} /> draws each with its WCAG contrast on every background.`;
  }
  return null;
}

function galleryHint(props: Record<string, unknown>): string | null {
  if (!Array.isArray(props.images) || props.images.length < 2) return null;
  const texts = props.images.map((im) => {
    if (typeof im === "string") return im.split("/").pop() ?? im;
    if (im && typeof im === "object") {
      const o = im as { src?: unknown; caption?: unknown; alt?: unknown };
      return [o.caption, o.alt, typeof o.src === "string" && !o.src.startsWith("data:") ? o.src.split("/").pop() : ""].filter((x) => typeof x === "string").join(" ");
    }
    return "";
  });
  const words = (re: RegExp) => texts.filter((t) => re.test(t.replace(/[-_.]/g, " "))).length;
  if (words(BEFORE_AFTER) >= Math.ceil(texts.length / 2))
    return `shows before and after shots: <Compare images={[before, after]} /> puts one pair under a draggable wipe with changed pixels counted, and <CompareGrid pairs={[{ ref, cand, label }]} /> (or folders={{ ref, cand }}) lays out many.`;
  // Two different device or theme words across the set (iPhone and iPad, light and dark), not one word that happens to match.
  const tokens = new Set(texts.flatMap((t) => [...t.replace(/[-_.]/g, " ").matchAll(DEVICE)].map((m) => m[0].toLowerCase())));
  if (tokens.size >= 2 && words(new RegExp(DEVICE.source, "i")) >= Math.ceil(texts.length / 2))
    return `captions name devices, themes or locales: <Screens shots={[{ screen: "Home", column: "Dark", src }]} /> puts one row per screen and one column per device or theme, so a missing shot shows.`;
  return null;
}

/** A cell this long is a paragraph: a row that tall stops reading as a table. */
export const PARAGRAPH_CHARS = 240;

/**
 * A Table or DataGrid whose text the person can't read at a glance: sentences in a DataGrid (one
 * line per cell, the rest only when the row is selected), or a paragraph in a Table cell.
 */
export function readabilityHint(name: string, props: Record<string, unknown>): string | null {
  if (name !== "Table" && name !== "DataGrid") return null;
  const rows = rowsOf(props);
  if (!rows.length) return null;
  // The columns the card shows: the ones it lists (minus those it renders or formats itself), else every key.
  const specs = Array.isArray(props.columns) ? props.columns : null;
  const keys = specs
    ? specs.flatMap((c) => (typeof c === "string" ? [c] : c && typeof c === "object" && typeof (c as { key?: unknown }).key === "string" && (c as { render?: unknown }).render == null && (c as { format?: unknown }).format == null ? [(c as { key: string }).key] : []))
    : [...new Set(rows.slice(0, 50).flatMap((r) => Object.keys(r)))];
  if (name === "DataGrid") {
    const prose = keys.filter((k) => wrapsColumn(rows.map((r) => r[k])));
    if (!prose.length) return null;
    return `${prose.map((k) => JSON.stringify(k)).join(", ")} ${prose.length === 1 ? "holds" : "hold"} sentences, and DataGrid cuts every cell to one line (the whole row shows only when the person selects it). For rows people read, use <Table>: it wraps sentences. Keep DataGrid for large data to filter, group and pivot.`;
  }
  for (const k of keys) {
    const long = rows.slice(0, 50).find((r) => typeof r[k] === "string" && (r[k] as string).length > PARAGRAPH_CHARS && ((r[k] as string).match(/\s+/g)?.length ?? 0) >= 10);
    if (long) return `column ${JSON.stringify(k)} holds a paragraph (${(long[k] as string).length} characters): a row that tall stops reading as a table. Keep cells to a phrase or a sentence; when each row needs a paragraph, use <List> with <Item title={...} detail={...} />, one item per row.`;
  }
  return null;
}

// ---------- Drawing the better component ----------
//
// A Table or Gallery whose data has one unambiguous shape is drawn as the component made for it:
// checks with pass or fail results as Acceptance, numbers before and after as Delta, screenshots
// captioned by device as Screens, one before and after pair as Compare. The rules are strict on
// purpose (a wrong guess is worse than none): every row has to fit, the Table can't be interactive,
// and every column it shows has a place in the target. The renderer and iris_check both call
// fitShape, so the check says exactly what the person sees. fit={false} keeps the Table or Gallery.

export type Fit =
  | { component: "Acceptance"; props: { criteria: { name: string; status: string; note?: string; evidence?: string }[] }; why: string }
  | { component: "Delta"; props: { rows: { label: string; before: number; after: number }[]; from: string; to: string; format?: string }; why: string }
  | { component: "Screens"; props: { shots: { screen: string; column: string; src: string }[]; title?: string }; why: string }
  | { component: "Compare"; props: { images: { src: string; label: string }[]; title?: string }; why: string };

/** A column the Table shows: its key, its label as shown, and its words. */
type Shown = Col & { label: string; render: boolean; format: unknown };

/** A heading the way a Table shows a bare key: "before_ms" reads "Before ms". */
const heading = (label: string) => {
  const spaced = label.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
  return spaced ? spaced[0].toUpperCase() + spaced.slice(1) : label;
};

/** The columns a Table shows, or null when one of them draws itself (a render function) and so can't move. */
function shownColumns(props: Record<string, unknown>, rows: Record<string, unknown>[]): Shown[] | null {
  const words = (key: string, label?: string) =>
    `${key} ${label ?? ""}`
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
  if (Array.isArray(props.columns) && props.columns.length) {
    const out: Shown[] = [];
    for (const c of props.columns) {
      if (typeof c === "string") out.push({ key: c, label: heading(c), words: words(c), render: false, format: undefined });
      else if (c && typeof c === "object" && typeof (c as { key?: unknown }).key === "string") {
        const o = c as { key: string; label?: unknown; render?: unknown; format?: unknown };
        // A label the card gives is shown as written; a bare key is humanized, as the Table does.
        const label = typeof o.label === "string" ? o.label : heading(o.key);
        out.push({ key: o.key, label, words: words(o.key, label), render: o.render != null, format: o.format });
      } else return null;
    }
    return out.some((c) => c.render) ? null : out;
  }
  const keys = [...new Set(rows.slice(0, 50).flatMap((r) => Object.keys(r)))];
  return keys.map((k) => ({ key: k, label: heading(k), words: words(k), render: false, format: undefined }));
}

/** A numbering column (#, n, No.) that counts 1, 2, 3 down the rows: it says nothing the target loses. */
function isIndex(c: Shown, rows: Record<string, unknown>[]): boolean {
  if (!/^(#|n|no\.?|num|idx|index|rank)$/i.test(c.label.trim()) && !/^(#|n|no|num|idx|index|rank)$/i.test(c.key)) return false;
  const start = Number(rows[0]?.[c.key]);
  return (start === 0 || start === 1) && rows.every((r, k) => Number(r[c.key]) === start + k);
}

/** Result words read as an Acceptance status only when that is all the cell says. */
const RESULT_STATUS: Record<string, string> = {
  pass: "passed", passed: "passed", ok: "passed", yes: "passed", done: "passed", verified: "passed", works: "passed", "✓": "passed", "✔": "passed", "✔️": "passed", "✅": "passed",
  fail: "failed", failed: "failed", no: "failed", missing: "failed", broken: "failed", "✗": "failed", "✘": "failed", "❌": "failed",
  blocked: "blocked",
  untested: "untested", "not tested": "untested", "not run": "untested", skipped: "untested", pending: "untested",
  claimed: "claimed",
};
/** Task words ("done", "pending") and yes or no read as results only in a column named for results, not in a status column. */
const TASK_WORDS = new Set(["done", "pending", "yes", "no", "missing"]);
const resultStatus = (v: unknown) => (typeof v === "string" ? RESULT_STATUS[v.trim().toLowerCase().replace(/[.!]+$/, "")] : typeof v === "boolean" ? (v ? "passed" : "failed") : undefined);

const EVIDENCE_COL = new Set(["evidence", "proof", "source", "link", "file", "path", "screenshot", "shot", "artifact"]);
/** A path, a path:line or a URL: something Acceptance can open. */
const pathOrUrl = (v: string) => /^(https?:\/\/\S+|\$?[\w~.\-/]*\/[\w.\-/]*\S*|[\w.\-]+\.[a-z0-9]{1,5}(:\d+)?)$/i.test(v.trim()) && !/\s/.test(v.trim());
const text = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : null);
const CHANGE = new Set(["change", "changes", "delta", "diff", "difference"]);

function fitTable(props: Record<string, unknown>): Fit | null {
  // A Table the person works with (filters, sorts, pages, clicks, selects) stays a Table.
  if (props.search === true || props.sort != null || props.bind != null || props.onRowClick != null || props.pageSize != null) return null;
  if (!Array.isArray(props.rows) || !props.rows.length || props.rows.length > 50) return null;
  if (!props.rows.every((r) => r && typeof r === "object" && !Array.isArray(r))) return null;
  const rows = props.rows as Record<string, unknown>[];
  const cols = shownColumns(props, rows);
  if (!cols || cols.length < 2) return null;
  const index = cols.find((c) => isIndex(c, rows));
  const rest = cols.filter((c) => c !== index);
  const names = rest.map((c) => c.key).join(", ");

  const before = find(rest, BEFORE) as Shown | undefined;
  const after = before ? (find(rest, AFTER, [before]) as Shown | undefined) : undefined;
  if (before && after) {
    const others = rest.filter((c) => c !== before && c !== after);
    // One before and after pair of screenshots: Compare, with the row's name as its caption.
    if (rows.length === 1 && others.length <= 1 && [before, after].every((c) => typeof rows[0][c.key] === "string" && IMAGE.test((rows[0][c.key] as string).trim()))) {
      const lab = others[0];
      if (lab && text(rows[0][lab.key]) == null) return null;
      return {
        component: "Compare",
        props: { images: [{ src: (rows[0][before.key] as string).trim(), label: before.label }, { src: (rows[0][after.key] as string).trim(), label: after.label }], ...(lab ? { title: text(rows[0][lab.key]) as string } : {}) },
        why: `holds one before and after pair of screenshots (${names})`,
      };
    }
    // Numbers before and after with a name for each row: Delta. A change column may come along; Delta works it out itself.
    const numbers = rows.every((r) => typeof r[before.key] === "number" && Number.isFinite(r[before.key]) && typeof r[after.key] === "number" && Number.isFinite(r[after.key]));
    if (!numbers) return null;
    const change = others.find((c) => c.words.some((w) => CHANGE.has(w)));
    const labels = others.filter((c) => c !== change);
    if (labels.length !== 1 || !rows.every((r) => typeof r[labels[0].key] === "string" && (r[labels[0].key] as string).trim())) return null;
    if (change && !rows.every((r) => changeMatches(r[change.key], r[before.key] as number, r[after.key] as number))) return null;
    if (labels[0].format != null || change?.format != null) return null;
    const format = before.format ?? after.format;
    if (before.format !== after.format || (format != null && typeof format !== "string")) return null;
    return {
      component: "Delta",
      props: { rows: rows.map((r) => ({ label: (r[labels[0].key] as string).trim(), before: r[before.key] as number, after: r[after.key] as number })), from: before.label, to: after.label, ...(typeof format === "string" ? { format } : {}) },
      why: `reads as before and after (${names})`,
    };
  }

  const crit = find(rest, CHECK) as Shown | undefined;
  if (!crit || rows.length < 2) return null;
  const named = find(rest, RESULT, [crit]) as Shown | undefined;
  const result = named ?? (find(rest, STATUS, [crit]) as Shown | undefined);
  if (!result) return null;
  const task = (v: unknown) => !named && typeof v === "string" && TASK_WORDS.has(v.trim().toLowerCase());
  if (!rows.every((r) => typeof r[crit.key] === "string" && (r[crit.key] as string).trim() && resultStatus(r[result.key]) && !task(r[result.key]))) return null;
  // At most a note and an evidence column besides; anything else would be lost.
  const others = rest.filter((c) => c !== crit && c !== result);
  let note: Shown | undefined;
  let evidence: Shown | undefined;
  for (const c of others) {
    if (c.format != null) return null;
    const vals = rows.map((r) => r[c.key]).filter((v) => v != null && v !== "");
    if (!vals.every((v) => typeof v === "string")) return null;
    const isEvidence = c.words.some((w) => EVIDENCE_COL.has(w)) && vals.length > 0 && vals.every((v) => pathOrUrl(v as string));
    if (isEvidence && !evidence) evidence = c;
    else if (!isEvidence && !note && c.words.some((w) => BASIS.has(w) || EVIDENCE_COL.has(w) || w === "details" || w === "comment" || w === "why" || w === "reason")) note = c;
    else return null;
  }
  return {
    component: "Acceptance",
    props: {
      criteria: rows.map((r) => ({
        name: (r[crit.key] as string).trim(),
        status: resultStatus(r[result.key]) as string,
        ...(note && text(r[note.key]) ? { note: text(r[note.key]) as string } : {}),
        ...(evidence && text(r[evidence.key]) ? { evidence: (text(r[evidence.key]) as string).trim() } : {}),
      })),
    },
    why: `reads as acceptance checks (${names})`,
  };
}

/** A change cell that says what Delta will work out: after minus before, or that difference written as text ("+12", "-3.5%"). */
function changeMatches(v: unknown, before: number, after: number): boolean {
  if (v == null || v === "") return true;
  if (typeof v === "number") return Math.abs(v - (after - before)) <= 1e-9 * Math.max(1, Math.abs(after), Math.abs(before));
  return typeof v === "string" && /^[+\-−±]?\s?[\d.,]+\s*%?$/.test(v.trim());
}

/** Device words in a caption, as people write them. */
const DEVICE_NAMES: Record<string, string> = {
  iphone: "iPhone", ipad: "iPad", mac: "Mac", macos: "macOS", ios: "iOS", android: "Android", desktop: "Desktop", phone: "Phone", mobile: "Mobile", tablet: "Tablet",
};
const THEME_NAMES: Record<string, string> = { light: "Light", dark: "Dark", "high contrast": "High contrast", rtl: "RTL", ltr: "LTR", portrait: "Portrait", landscape: "Landscape" };
const DEVICE_WORD = /\b(?:on\s+)?(iphone|ipad|macos|mac|ios|android|desktop|phone|mobile|tablet|light|dark|high contrast|rtl|ltr|portrait|landscape)(?:\s+(?:mode|theme))?\b/gi;

type GalleryImage = { src: string; text: string; caption?: string };

function galleryImages(images: unknown[]): GalleryImage[] | null {
  const out: GalleryImage[] = [];
  for (const im of images) {
    if (typeof im === "string") {
      if (!im.trim()) return null;
      out.push({ src: im, text: fileWords(im) });
    } else if (im && typeof im === "object" && typeof (im as { src?: unknown }).src === "string") {
      const o = im as { src: string; caption?: unknown; alt?: unknown };
      const caption = typeof o.caption === "string" && o.caption.trim() ? o.caption.trim() : undefined;
      const alt = typeof o.alt === "string" && o.alt.trim() ? o.alt.trim() : undefined;
      out.push({ src: o.src, text: caption ?? alt ?? fileWords(o.src), caption: caption ?? alt });
    } else return null;
  }
  return out;
}

/** A file name as words: "settings-iphone-dark.png" reads "settings iphone dark". */
function fileWords(src: string): string {
  if (src.startsWith("data:")) return "";
  return (src.split(/[\\/]/).pop() ?? "").replace(/\.[a-z0-9]+$/i, "").replace(/[-_.]+/g, " ").trim();
}

function fitGallery(props: Record<string, unknown>): Fit | null {
  // A Gallery laid out with its own column count stays as laid out.
  if (props.columns != null) return null;
  if (!Array.isArray(props.images) || props.images.length < 2 || props.images.length > 120) return null;
  const images = galleryImages(props.images);
  if (!images) return null;
  const title = typeof props.title === "string" && props.title.trim() ? props.title.trim() : undefined;
  // One before and one after shot: Compare, before first.
  if (images.length === 2) {
    const isBefore = (t: string) => /\b(before|baseline)\b/i.test(t) && !/\bafter\b/i.test(t);
    const isAfter = (t: string) => /\bafter\b/i.test(t) && !/\b(before|baseline)\b/i.test(t);
    const [a, b] = images;
    const pair = isBefore(a.text) && isAfter(b.text) ? [a, b] : isBefore(b.text) && isAfter(a.text) ? [b, a] : null;
    if (pair)
      return {
        component: "Compare",
        props: { images: pair.map((im, k) => ({ src: im.src, label: im.caption ?? (k ? "After" : "Before") })), ...(title ? { title } : {}) },
        why: "shows one before and after pair",
      };
  }
  // Screenshots captioned by device: Screens, one row per screen and one column per device (and theme).
  const shots: { screen: string; column: string; src: string }[] = [];
  let device = false;
  for (const im of images) {
    const words: string[] = [];
    const rest = im.text.replace(DEVICE_WORD, (_m, w: string) => {
      const k = w.toLowerCase();
      if (DEVICE_NAMES[k]) device = true;
      words.push(DEVICE_NAMES[k] ?? THEME_NAMES[k]);
      return " ";
    });
    if (!words.length) return null;
    const screen = rest
      .replace(/[,·•|/()[\]:;–—]+/g, " ")
      .replace(/\s+-\s+|^\s*-\s*|\s*-\s*$/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    shots.push({ screen: screen ? screen[0].toUpperCase() + screen.slice(1) : "", column: words.join(" "), src: im.src });
  }
  // A theme word alone ("Light roast", "Dark roast") is not enough: at least one device has to be named.
  if (!device) return null;
  const named = shots.filter((s) => s.screen).length;
  if (named && named !== shots.length) return null;
  if (!named) for (const s of shots) s.screen = title ?? "Screen";
  const columns = new Set(shots.map((s) => s.column));
  const screens = new Set(shots.map((s) => s.screen));
  if (columns.size < 2) return null;
  if (new Set(shots.map((s) => `${s.screen}\n${s.column}`)).size !== shots.length) return null;
  // A matrix, not a set of unrelated shots: some screen is shot on two columns, and most cells are
  // filled (product photos "iPhone 15 Pro", "iPad Air" would be a grid of Missing tiles).
  if (![...screens].some((sc) => shots.filter((s) => s.screen === sc).length >= 2)) return null;
  if (shots.length < 0.6 * screens.size * columns.size) return null;
  return { component: "Screens", props: { shots, ...(title ? { title } : {}) }, why: "captions name devices" };
}

/** The component a Table or Gallery is drawn as when its data has one unambiguous shape, or null to draw it as written. */
export function fitShape(name: string, props: Record<string, unknown>): Fit | null {
  if (props.fit === false) return null;
  if (name === "Table") return fitTable(props);
  if (name === "Gallery") return fitGallery(props);
  return null;
}

/** A rewrite hint for a component whose data fits a more specific one, or null. */
export function shapeHint(name: string, props: Record<string, unknown>): string | null {
  const fit = name === "Table" || name === "Gallery" ? fitShape(name, props) : null;
  if (fit) return `${fit.why}, so Iris already draws it as <${fit.component}>; nothing to rewrite. fit={false} keeps the plain ${name}.`;
  if (name === "Table" || name === "DataGrid") return tableHint(props);
  if (name === "Gallery") return galleryHint(props);
  return null;
}
