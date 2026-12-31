// DiffReview: a unified diff the person comments on line by line and accepts or rejects hunk by
// hunk. Parsing, where a saved comment belongs after the diff moved on, and the summary the agent
// gets: every point with its file, line and the line quoted.
import { hashText } from "./hash";

export type LineKind = "same" | "add" | "del";
export type Side = "new" | "old";

export interface DiffLine {
  kind: LineKind;
  text: string;
  /** Line number in the old file; null on an added line. */
  old: number | null;
  /** Line number in the new file; null on a removed line. */
  new: number | null;
}

export interface DiffHunk {
  /** Stable while the hunk's own lines stay the same, wherever it moves in the file. */
  id: string;
  /** What git prints after the second @@: the function or section it is in. */
  context: string;
  oldStart: number;
  newStart: number;
  lines: DiffLine[];
}

export interface ReviewFile {
  path: string;
  previous: string | null;
  kind: "added" | "deleted" | "renamed" | "modified";
  binary: boolean;
  added: number;
  removed: number;
  hunks: DiffHunk[];
}

export type Verdict = "accept" | "reject";

export interface LineComment {
  file: string;
  side: Side;
  line: number;
  /** Last line of a range; the same as line for one line. */
  end: number;
  /** How many diff lines it covers, when the range runs from a removed line into added ones or back. */
  lines?: number;
  /** The first line it is about, to find it again; null when whoever wrote the comment did not say. */
  quote: string | null;
  note: string;
  /** The hunk it was written on and the line's place in it, which hold while that hunk stays the same. */
  hunk?: string;
  at?: number;
}

/** The comment being written, saved as it is typed; `old` is the saved comment it will replace. */
export interface Draft {
  on: LineComment;
  old: LineComment | null;
}

export interface DiffReviewState {
  comments: LineComment[];
  /** Verdicts by hunk id. */
  hunks: Record<string, Verdict>;
  note: string;
  draft: Draft | null;
}

export const MAX_DIFF_LINES = 20_000;
export const MAX_COMMENTS = 500;

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

/** A path as git writes it: a/ and b/ prefixes go, quoted names with octal escapes read as UTF-8. */
function cleanPath(raw: string): string | null {
  let p = raw.replace(/\t.*$/, "").trim();
  if (p.startsWith('"') && p.endsWith('"') && p.length > 1) {
    const bytes: number[] = [];
    const s = p.slice(1, -1);
    for (let i = 0; i < s.length; i++) {
      const oct = /^\\([0-7]{3})/.exec(s.slice(i, i + 4));
      if (oct) {
        bytes.push(parseInt(oct[1], 8));
        i += 3;
      } else if (s[i] === "\\" && i + 1 < s.length) {
        i++;
        bytes.push(...new TextEncoder().encode(s[i] === "t" ? "\t" : s[i] === "n" ? "\n" : s[i]));
      } else bytes.push(...new TextEncoder().encode(s[i]));
    }
    p = new TextDecoder().decode(new Uint8Array(bytes));
  }
  if (p === "/dev/null") return null;
  return p.replace(/^[abciow]\//, "");
}

/** The files of a unified diff. `path` names the file when the diff is only hunks. */
export function parseDiff(text: string, path?: string): { files: ReviewFile[]; problems: string[] } {
  const files: ReviewFile[] = [];
  const problems: string[] = [];
  let file: ReviewFile | null = null;
  let hunk: DiffHunk | null = null;
  let oldLeft = 0;
  let newLeft = 0;
  let oldAt = 0;
  let newAt = 0;
  let total = 0;
  let cut = false;
  const start = (p: string): ReviewFile => {
    const f: ReviewFile = { path: p, previous: null, kind: "modified", binary: false, added: 0, removed: 0, hunks: [] };
    files.push(f);
    hunk = null;
    return f;
  };
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (hunk && (oldLeft > 0 || newLeft > 0)) {
      const sign = l[0];
      // The counts in the header, not the look of a line, say where a hunk ends: a removed "-- x" reads as "--- x".
      const kind: LineKind | null = sign === "+" ? "add" : sign === "-" ? "del" : sign === " " || l === "" ? "same" : null;
      if (sign === "\\") continue;
      if (kind) {
        if (l === "" && i === lines.length - 1) break;
        if (++total > MAX_DIFF_LINES) {
          cut = true;
          break;
        }
        hunk.lines.push({ kind, text: l.slice(1), old: kind === "add" ? null : oldAt, new: kind === "del" ? null : newAt });
        if (kind !== "add") (oldAt++, oldLeft--);
        if (kind !== "del") (newAt++, newLeft--);
        if (kind === "add") file!.added++;
        if (kind === "del") file!.removed++;
        continue;
      }
      oldLeft = newLeft = 0;
    }
    const h = HUNK.exec(l);
    if (h) {
      file ??= start(path || "the file");
      oldAt = Number(h[1]);
      newAt = Number(h[3]);
      oldLeft = h[2] == null ? 1 : Number(h[2]);
      newLeft = h[4] == null ? 1 : Number(h[4]);
      hunk = { id: "", context: h[5].trim(), oldStart: oldAt, newStart: newAt, lines: [] };
      file.hunks.push(hunk);
      continue;
    }
    if (l.startsWith("diff --git ")) {
      const m = /^diff --git (?:"?a\/.*"?) ("?b\/.*)$/.exec(l);
      file = start((m && cleanPath(m[1])) || path || "the file");
    } else if (l.startsWith("--- ") && lines[i + 1]?.startsWith("+++ ")) {
      const from = cleanPath(l.slice(4));
      const to = cleanPath(lines[i + 1].slice(4));
      // A plain diff (no "diff --git" line) starts a file here.
      if (!file || file.hunks.length) file = start(to ?? from ?? path ?? "the file");
      file.path = to ?? from ?? file.path;
      if (!from) file.kind = "added";
      else if (!to) file.kind = "deleted";
      i++;
    } else if (file && !file.hunks.length) {
      if (l.startsWith("new file")) file.kind = "added";
      else if (l.startsWith("deleted file")) file.kind = "deleted";
      else if (l.startsWith("rename from ")) {
        file.kind = "renamed";
        file.previous = cleanPath(l.slice(12));
      } else if (l.startsWith("rename to ")) file.path = cleanPath(l.slice(10)) ?? file.path;
      else if (/^(Binary files|GIT binary patch)/.test(l)) file.binary = true;
    }
  }
  // One count for the whole diff: a path can appear in it more than once (git log -p).
  const seen = new Map<string, number>();
  for (const f of files) {
    for (const h of f.hunks) {
      const body = `${f.path}\n${h.lines.map((x) => `${x.kind[0]}${x.text}`).join("\n")}`;
      const key = `${hashText(body)}${body.length.toString(36)}`;
      const n = seen.get(key) ?? 0;
      seen.set(key, n + 1);
      h.id = n ? `${key}.${n}` : key;
    }
  }
  if (cut) problems.push(`showing the first ${MAX_DIFF_LINES.toLocaleString("en-US")} lines of the diff`);
  if (!files.length && text.trim()) problems.push("this is not a unified diff: it has no @@ hunks");
  else if (files.length && files.every((f) => !f.hunks.length && !f.binary && f.kind === "modified")) problems.push("the diff has no @@ hunks to review");
  return { files, problems };
}

/** The number a line goes by: the new file's, or the old file's for a removed line. */
export function lineRef(l: DiffLine): { side: Side; line: number } {
  return l.new != null ? { side: "new", line: l.new } : { side: "old", line: l.old ?? 0 };
}

function readComment(v: unknown): LineComment | null {
  if (!v || typeof v !== "object") return null;
  const x = v as Record<string, unknown>;
  const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n);
  if (typeof x.file !== "string" || !whole(x.line) || typeof x.note !== "string" || !x.note.trim()) return null;
  return {
    file: x.file,
    side: x.side === "old" ? "old" : "new",
    line: x.line,
    end: whole(x.end) && x.end >= x.line ? x.end : x.line,
    quote: typeof x.quote === "string" ? x.quote : null,
    note: x.note,
    ...(whole(x.lines) && x.lines > 1 ? { lines: x.lines } : {}),
    ...(typeof x.hunk === "string" && whole(x.at) && x.at >= 0 ? { hunk: x.hunk, at: x.at } : {}),
  };
}

export function readReview(v: unknown): DiffReviewState {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const comments: LineComment[] = [];
  let draft: Draft | null = null;
  for (const c of Array.isArray(o.comments) ? o.comments.slice(0, MAX_COMMENTS + 1) : []) {
    const read = readComment(c);
    if (!read) continue;
    if ((c as { draft?: unknown }).draft !== true || draft) {
      comments.push(read);
      continue;
    }
    // The comment it replaces stays in force until the draft is kept.
    const old = readComment((c as { replaces?: unknown }).replaces);
    if (old) comments.push(old);
    draft = { on: read, old };
  }
  const hunks: Record<string, Verdict> = {};
  if (o.hunks && typeof o.hunks === "object" && !Array.isArray(o.hunks)) {
    for (const [id, d] of Object.entries(o.hunks as Record<string, unknown>)) if (d === "accept" || d === "reject") hunks[id] = d;
  }
  return { comments, hunks, note: typeof o.note === "string" ? o.note : "", draft };
}

/** Every comment that counts: the saved ones, with the one being written in its place. */
export function allComments(s: DiffReviewState): LineComment[] {
  const { draft } = s;
  if (!draft?.on.note.trim()) return s.comments;
  return [...s.comments.filter((c) => !(draft.old && sameSpot(c, draft.old)) && !sameSpot(c, draft.on)), draft.on];
}

/** Turns what is being written into a saved comment. */
export const keepDraft = (s: DiffReviewState): DiffReviewState => (s.draft ? { ...s, comments: allComments(s), draft: null } : s);

/** The review as it is stored, and as a card's own Submit sends it: words still being typed are in it. */
export function packReview(s: DiffReviewState): { comments: object[]; hunks: Record<string, Verdict>; note: string } {
  const draft = s.draft?.on.note.trim() ? s.draft : null;
  return { comments: allComments(s).map((c) => (draft && c === draft.on ? { ...c, draft: true, ...(draft.old ? { replaces: draft.old } : {}) } : c)), hunks: s.hunks, note: s.note };
}

export interface Anchor {
  comment: LineComment;
  /** Where it shows: the last line of its range in the hunk. */
  hunk: string;
  from: number;
  to: number;
}

/**
 * Where each comment belongs in the diff as it is now: its own place while the hunk it was written on
 * is the same, else the nearest line that reads the same, else nowhere (the text it was about is
 * gone). Blank lines all read the same, so one is only found again by its number.
 */
export function anchorLineComments(files: ReviewFile[], comments: LineComment[]): { at: Anchor[]; lost: LineComment[] } {
  const at: Anchor[] = [];
  const lost: LineComment[] = [];
  if (!comments.length) return { at, lost };
  const byId = new Map(files.flatMap((f) => f.hunks.map((h) => [h.id, h] as const)));
  for (const c of comments) {
    const number = (l: DiffLine) => (c.side === "new" ? l.new : l.kind === "del" ? l.old : null);
    let best: { hunk: DiffHunk; k: number; off: number } | null = null;
    const same = c.hunk != null ? byId.get(c.hunk) : undefined;
    const there = same?.lines[c.at ?? -1];
    if (same && there && number(there) != null && (c.quote === null || there.text === c.quote)) best = { hunk: same, k: c.at!, off: 0 };
    for (const f of best ? [] : files) {
      if (f.path !== c.file) continue;
      for (const h of f.hunks) {
        for (let k = 0; k < h.lines.length; k++) {
          const l = h.lines[k];
          const n = number(l);
          if (n == null) continue;
          const off = Math.abs(n - c.line);
          if (c.quote === null ? off : c.quote.trim() ? l.text !== c.quote : off || l.text.trim()) continue;
          if (!best || off < best.off) best = { hunk: h, k, off };
        }
      }
    }
    if (!best) {
      lost.push(c);
      continue;
    }
    let to = best.k;
    for (let k = best.k + 1, left = c.end - c.line; k < best.hunk.lines.length && left > 0; k++) {
      if (number(best.hunk.lines[k]) == null) continue;
      to = k;
      left--;
    }
    if (c.lines) to = Math.min(best.k + c.lines, best.hunk.lines.length) - 1;
    at.push({ comment: c, hunk: best.hunk.id, from: best.k, to });
  }
  return { at, lost };
}

/** The part of a file's hunks to draw: `cap` lines, cut inside a hunk too, and always the line in `keep`. */
export function firstLines(hunks: DiffHunk[], cap: number, keep?: { hunk: string; to: number } | null): { shown: { hunk: DiffHunk; count: number }[]; hidden: number } {
  let room = cap;
  let before = 0;
  for (const h of hunks) {
    if (keep?.hunk === h.id) room = Math.max(room, before + keep.to + 1);
    before += h.lines.length;
  }
  const shown: { hunk: DiffHunk; count: number }[] = [];
  let used = 0;
  for (const h of hunks) {
    if (used >= room && h.lines.length) break;
    const count = Math.min(h.lines.length, room - used);
    shown.push({ hunk: h, count });
    used += count;
  }
  return { shown, hidden: before - used };
}

/** A comment on lines from..to of a hunk. A range that ends on another side keeps to its first line's numbering. */
export function commentOn(file: ReviewFile, hunk: DiffHunk, from: number, to: number, note: string): LineComment {
  const { side, line } = lineRef(hunk.lines[from]);
  let end = line;
  for (let k = from; k <= to; k++) {
    const l = hunk.lines[k];
    const n = side === "new" ? l.new : l.kind === "del" ? l.old : null;
    if (n != null) end = n;
  }
  const last = lineRef(hunk.lines[to]).side;
  return { file: file.path, side, line, end, quote: hunk.lines[from].text, note, hunk: hunk.id, at: from, ...(last !== side ? { lines: to - from + 1 } : {}) };
}

/** The same lines of the same hunk; a path can be in a diff twice, with the same numbers. */
export const sameSpot = (a: LineComment, b: LineComment) => a.file === b.file && a.side === b.side && a.line === b.line && a.end === b.end && a.lines === b.lines && (a.hunk == null || b.hunk == null || a.hunk === b.hunk);

const place = (c: { file: string; line: number; end: number; side: Side; lines?: number }) => `${c.file}:${c.line}${c.end > c.line ? `-${c.end}` : ""}${c.side === "old" ? " (removed)" : ""}${c.lines ? `, ${c.lines} lines of the diff from there` : ""}`;

export function hunkSpan(h: DiffHunk): { side: Side; line: number; end: number } {
  const news = h.lines.filter((l) => l.kind === "add").map((l) => l.new!);
  const side: Side = news.length ? "new" : "old";
  const nums = news.length ? news : h.lines.filter((l) => l.kind === "del").map((l) => l.old!);
  if (!nums.length) return { side: "new", line: h.newStart, end: h.newStart };
  return { side, line: nums[0], end: nums[nums.length - 1] };
}

/** The first line a hunk changes, with its sign. */
function hunkQuote(h: DiffHunk): string {
  const l = h.lines.find((x) => x.kind !== "same" && x.text.trim()) ?? h.lines.find((x) => x.kind !== "same");
  return l ? `${l.kind === "add" ? "+" : "-"} ${l.text.trim()}` : "";
}

export interface ReviewAnswer {
  comments: { file: string; line: number; end?: number; side?: "old"; quote: string; note: string }[];
  rejected: { file: string; lines: string; quote: string }[];
  accepted: number;
  undecided: number;
  note: string;
  summary: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** One line of the diff as a markdown quote; code spans need a fence longer than any backticks inside. */
function quoted(line: string): string {
  const t = line.replace(/\s+$/, "").slice(0, 200);
  const fence = "`".repeat(Math.max(0, ...(t.match(/`+/g) ?? []).map((x) => x.length)) + 1);
  const pad = fence.length > 1 || /^\s|\s$/.test(t) ? " " : "";
  return t.trim() ? `${fence}${pad}${t}${pad}${fence}` : "(an empty line)";
}

/** What the agent gets: every comment and rejected hunk with its place and the line quoted, in the diff's order. */
export function reviewAnswer(files: ReviewFile[], state: DiffReviewState): ReviewAnswer {
  const said = allComments(state);
  const { at, lost } = anchorLineComments(files, said);
  const where = new Map(at.map((a) => [a.comment, a]));
  const hunkAt = new Map(files.flatMap((f, k) => f.hunks.map((h) => [h.id, { f, h, k }] as const)));
  const placed = said.map((c) => {
    const a = where.get(c);
    const spot = a && hunkAt.get(a.hunk);
    // Numbers as the diff has them now, not as they were when the comment was written.
    if (a && spot) return { c: commentOn(spot.f, spot.h, a.from, a.to, c.note), k: spot.k };
    const k = files.findIndex((f) => f.path === c.file);
    return { c, k: k < 0 ? files.length : k };
  });
  const comments = placed.sort((a, b) => a.k - b.k || a.c.line - b.c.line).map((x) => x.c);
  const all = files.flatMap((f) => f.hunks.map((h) => ({ f, h })));
  const rejected = all.filter(({ h }) => state.hunks[h.id] === "reject");
  const accepted = all.filter(({ h }) => state.hunks[h.id] === "accept").length;
  const undecided = all.length - accepted - rejected.length;
  const note = state.note.trim();

  const counts = [comments.length ? plural(comments.length, "comment") : "", rejected.length ? `${plural(rejected.length, "hunk")} rejected` : "", accepted ? `${plural(accepted, "hunk")} accepted` : "", undecided && (accepted || rejected.length) ? `${undecided.toLocaleString("en-US")} not decided` : ""].filter(Boolean);
  const what = files.length ? `the change to ${files.length === 1 ? files[0].path : plural(files.length, "file")}` : "a change that is no longer in the diff";
  const out = [`Review of ${what}${counts.length ? `: ${counts.join(", ")}` : ""}.`];
  if (note) out.push("", note);
  if (comments.length) {
    out.push("", "Comments:");
    const gone = new Set(lost);
    for (const c of comments) {
      out.push(`- ${place(c)}${gone.has(c) ? " (that line has since changed)" : ""}${c.quote === null ? "" : `: ${quoted(c.quote)}`}`);
      for (const l of c.note.trim().split("\n")) out.push(`  ${l}`);
    }
  }
  if (rejected.length) {
    out.push("", "Rejected, please take these out or redo them:");
    for (const { f, h } of rejected) out.push(`- ${place({ file: f.path, ...hunkSpan(h) })}: ${quoted(hunkQuote(h))}`);
  }
  return {
    comments: comments.map((c) => ({ file: c.file, line: c.line, ...(c.end > c.line ? { end: c.end } : {}), ...(c.side === "old" ? { side: "old" as const } : {}), quote: c.quote ?? "", note: c.note.trim() })),
    rejected: rejected.map(({ f, h }) => {
      const s = hunkSpan(h);
      return { file: f.path, lines: s.end > s.line ? `${s.line}-${s.end}` : String(s.line), quote: hunkQuote(h) };
    }),
    accepted,
    undecided,
    note,
    summary: out.join("\n"),
  };
}

/** Whether there is anything to send. */
export function hasReview(files: ReviewFile[], s: DiffReviewState): boolean {
  return allComments(s).length > 0 || s.note.trim() !== "" || files.some((f) => f.hunks.some((h) => s.hunks[h.id]));
}
