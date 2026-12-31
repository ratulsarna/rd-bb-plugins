// How a Table lays out a text column: sentences wrap over as many lines as they need; short
// labels, IDs, paths and hashes stay on one line (a row whose cell is still cut opens in full on a
// click). Shared by the Table view and iris_check, so the check says what the person will see.

/** A value this long with a space in it is a sentence: cut to one line it can't be read. */
export const SENTENCE_CHARS = 40;

/** Words with spaces between them, not a path that has a space in it ("~/Library/Application Support/..."). */
const pathLike = (v: string) => /(^|\s)\S*[\\/]\S*[\\/]/.test(v);
/** Words with spaces between them, not a path that has a space in it. */
const hasWords = (v: string) => /\s/.test(v.trim()) && !pathLike(v);
export const isSentence = (v: string) => hasWords(v) && v.trim().length >= SENTENCE_CHARS;

const sample = (values: readonly unknown[]) => values.filter((v): v is string => typeof v === "string" && v.trim() !== "").slice(0, 50);

/** A column whose values are mostly sentences of some length: the row's main text, which leads it when rows stack. */
export function proseColumn(values: readonly unknown[]): boolean {
  const text = sample(values);
  if (!text.length) return false;
  const prose = text.filter(hasWords);
  return prose.length / text.length >= 0.5 && text.reduce((n, v) => n + v.length, 0) / text.length >= 28;
}

/** Whether a left-aligned text column wraps, from a sample of its values. */
export function wrapsColumn(values: readonly unknown[]): boolean {
  // Mostly prose, or any one sentence: a short-answer column ("OK", "Right number") with one long
  // reason among them wraps too, instead of cutting that reason.
  return proseColumn(values) || sample(values).some((v) => isSentence(v));
}

// ---------- Rows that stack ----------
//
// When a Table's columns can't fit (a phone, a side panel, a seven-column table in chat), each row
// becomes a block. The block is headed by the row's identity: its number, then its name (the first
// short text column), with short status-like values as chips on the same line. The row's sentence
// reads under it, and every other column follows as a label and its value.

/** Words in a column name that mark a status: its values read as chips on a stacked row's heading. */
const STATUS_WORDS = new Set(["status", "result", "results", "outcome", "verdict", "severity", "priority", "health", "ci"]);
const LOOSE_STATUS_WORDS = new Set(["state", "risk"]);
/** Values that are statuses whatever the column is called. */
const STATUS_VALUES = new Set([
  "pass", "passed", "fail", "failed", "failing", "ok", "error", "warn", "warning", "done", "todo", "to do", "blocked", "open", "closed", "merged", "draft", "pending", "running", "queued", "skipped",
  "flaky", "yes", "no", "high", "medium", "low", "critical", "major", "minor", "p0", "p1", "p2", "p3", "in progress", "in review", "on track", "at risk", "off track", "not started", "shipped", "live",
  "ready", "waiting", "success", "succeeded", "cancelled", "canceled", "green", "red", "amber", "✓", "✔", "✗", "✅", "❌",
]);

/** A value short enough to sit in a chip: a word or two, not a sentence or a path. */
const chipSized = (v: string) => v.trim().length <= 20 && v.trim().split(/\s+/).length <= 3 && !/[\\/]/.test(v);

/**
 * Whether a column holds statuses: short values in a column named like one, values that are all
 * status words, or a column the card gave a tone.
 */
export function statusColumn(label: string, values: readonly unknown[], toned = false): boolean {
  const text = sample(values);
  if (!text.length || text.length < values.filter((v) => v != null && v !== "").length) return false;
  if (!text.every(chipSized)) return false;
  if (toned) return true;
  const words = label.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const known = text.filter((v) => STATUS_VALUES.has(v.trim().toLowerCase())).length;
  // "State" and "Risk" also name places and other things: there, half the values have to be status words.
  if (words.some((w) => LOOSE_STATUS_WORDS.has(w))) return known * 2 >= text.length;
  if (words.some((w) => STATUS_WORDS.has(w))) return true;
  return known === text.length;
}

/** The tone a status word carries when the card gives none: only the unmistakable ones. */
export function statusTone(v: unknown): "good" | "bad" | "warn" | null {
  const t = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (/^(pass(ed)?|ok|done|merged|success|succeeded|shipped|on track|green|yes|✓|✔|✅)$/.test(t)) return "good";
  if (/^(fail(ed|ing)?|error|blocked|critical|off track|red|✗|❌)$/.test(t)) return "bad";
  if (/^(warn(ing)?|flaky|at risk|amber)$/.test(t)) return "warn";
  return null;
}

/** What a stacked row needs to know about a column. */
export interface StackColumn {
  label: string;
  align?: "left" | "right" | "center";
  fluid?: boolean;
  wrap?: boolean;
  prose?: boolean;
  /** Short status-like values, drawn as chips on the heading. */
  status?: boolean;
  /** Average length of its text values. */
  avg?: number;
}

/** A name is short: a phrase, not a sentence. */
const NAME_CHARS = 60;
const MAX_CHIPS = 2;

/** How a stacked row lays out its columns: number, name and chips on one line, the sentence under it, the rest as labels and values. */
export function stackLayout<C extends StackColumn>(cols: readonly C[]): { index: C | null; head: C; chips: C[]; body: C | null; rest: C[] } {
  const index = cols.length > 1 && cols[0].align === "right" && /^(#|no\.?|n|rank)$/i.test(cols[0].label) ? cols[0] : null;
  const chips = cols.filter((c) => c !== index && c.status).slice(0, MAX_CHIPS);
  const text = cols.filter((c) => c !== index && !chips.includes(c) && c.align !== "right");
  const sentence = (c: C) => c.prose || c.fluid || c.wrap;
  // The row's name: the first short text column that is not its sentence.
  const name = text.find((c) => !c.prose && !c.wrap && (c.avg ?? 0) <= NAME_CHARS) ?? null;
  const body = text.find((c) => c !== name && c.prose) ?? text.find((c) => c !== name && sentence(c)) ?? null;
  // No name: the sentence leads, as it always has.
  const head = name ?? body ?? text[0] ?? cols.find((c) => c !== index) ?? cols[0];
  const below = head === body ? null : body;
  return { index, head, chips: chips.filter((c) => c !== head), body: below, rest: cols.filter((c) => c !== index && c !== head && c !== below && !chips.includes(c)) };
}
