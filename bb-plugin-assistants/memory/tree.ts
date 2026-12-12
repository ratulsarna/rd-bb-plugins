// The chat log, its summary tree and the view, as Taelin's optchat.md describes them.
// No model calls here: the host takes jobs, runs the compactions and hands back lines.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isScriptMessage, zonedDate } from "./history";

/** A summary line's hard limit in bytes: the retry trigger, and the most a target may ask for. */
export const LINE = 512;
/** Summaries in flight at once. The gist uses 8 for a cloud API. */
export const DEFAULT_POOL = 8;
export const VIEW_HI = 128_000;
const VIEW_LO = 64_000;
const CVIEW_HI = 32_000;
const CVIEW_LO = 16_000;
/** Longest text of one stored message, in characters. */
export const CLIP = 30_000;
// Two previews fit on one line. Two such pairs go to the model together.
const PREVIEW_BYTES = Math.floor((LINE - 1) / 2);
const GROUP_RECORD_BYTES = 7_500;
const PENDING = "(not summarized yet: zoom it)";

export const KINDS = ["user", "unii", "tool", "echo", "work", "note"] as const;
export type Kind = (typeof KINDS)[number];
/** `src` is where the record came from, `<stream>:<position>#<n>`: the n-th record made at that position. */
export type Msg = { i: number; kind: Kind; text: string; size: number; date: string; src?: string };
/** A position in a source stream, such as an entry of a conversation or a line of a file; `n` counts its records. */
export type Source = { stream: string; at: number; n: number };
export type Node = { l: number; i: number; text: string; size: number; preview?: true };
/** node(l, i): the 2^l messages from i·2^l on. */
export type Ref = [l: number, i: number];
type View = { refs: Ref[]; shrinking: boolean };

export const bytes = (s: string) => Buffer.byteLength(s);
const start = ([l, i]: Ref) => i * 2 ** l;
const end = ([l, i]: Ref) => (i + 1) * 2 ** l;
export const label = (r: Ref) => `${start(r)}+${2 ** r[0]}`;
const key = ([l, i]: Ref) => `${l}:${i}`;

/**
 * Index of the most due sibling pair whose parent is built, the oldest on ties, or -1.
 * due = (T - last) / 2^l, written as (T + 1) / 2^l - i: the same order, shifted by 2.
 */
export function pickMerge(view: Ref[], T: number, built: (r: Ref) => boolean): number {
  let best = -1;
  let bestDue = -Infinity;
  for (let k = 0; k + 1 < view.length; k++) {
    const [l, i] = view[k];
    const [l2, i2] = view[k + 1];
    if (l !== l2 || i % 2 !== 0 || i2 !== i + 1 || !built([l + 1, i / 2])) continue;
    const due = (T + 1) / 2 ** l - i;
    if (due > bestDue) [best, bestDue] = [k, due];
  }
  return best;
}

export function mergeAt(view: Ref[], k: number): void {
  const [l, i] = view[k];
  view.splice(k, 2, [l + 1, i / 2]);
}

/** The reply is not shown again: a model shown its own line cut at the limit hands the cut back, marker and all. */
export function tooLong(reply: string): string {
  return `Too long: your line is ${bytes(reply)} bytes, over the ${LINE}-byte limit. Write
the whole line again for the same <input>, about ${bytes(reply) - LINE + 40} bytes shorter, cutting the
least valuable items.`;
}

/** The reply as a node line: trimmed, without an id+n| head the model may add anyway. */
export const cleanLine = (reply: string) => reply.trim().replace(/^\d+\+\d+\|\s*/, "");

/** Tool output keeps its head and tail; other long text becomes several messages in a row. */
function pieces(kind: Kind, text: string): string[] {
  const chars = [...text];
  if (chars.length <= CLIP) return [text];
  if (kind === "echo") {
    const half = CLIP / 2;
    return [`${chars.slice(0, half).join("")}\n[... ${chars.length - CLIP} characters clipped ...]\n${chars.slice(-half).join("")}`];
  }
  const out: string[] = [];
  for (let k = 0; k < chars.length; k += CLIP) out.push(chars.slice(k, k + CLIP).join(""));
  return out;
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * This boot: a pid from an earlier boot names no live process. The kernel's boot id, or off Linux the boot
 * time to the minute.
 */
const BOOT = (() => {
  try {
    return fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  } catch {
    return String(Math.round((Date.now() / 1000 - os.uptime()) / 60));
  }
})();

/** Chats open in this process, which shares one pid. */
const OPEN = new Set<string>();

function readLines<T>(dir: string): T[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".jsonl"))
    .sort()
    .flatMap((f) => {
      const file = path.join(dir, f);
      let text = fs.readFileSync(file, "utf8");
      // A write a crash cut short leaves an unterminated tail: cut it, so the next append starts a clean
      // line. A corrupt record that did end its line still throws.
      const whole = text.lastIndexOf("\n") + 1;
      if (whole < text.length) {
        text = text.slice(0, whole);
        fs.truncateSync(file, Buffer.byteLength(text));
      }
      return text.split("\n").filter(Boolean).map((x) => JSON.parse(x) as T);
    });
}

export type Job = { ref: Ref; prompt: string };

/** Lines in record order, as runs of one file each: whatever part of a batch lands is a prefix. */
type Runs = Array<{ file: string; lines: string }>;
const emptyBatch = () => ({ main: [] as Runs, tree: [] as Runs, view: false });

export class Chat {
  readonly dir: string;
  readonly msgs: Msg[] = [];
  private nodes = new Map<string, Node>();
  private view: View = { refs: [], shrinking: false };
  private cview: View = { refs: [], shrinking: false };
  /** Long messages not built yet, oldest first: only the first `pool` may start. */
  private unbuilt: number[] = [];
  /** Merges whose halves are built. */
  private merges: Ref[] = [];
  /** Queued or running, so nothing is started twice. */
  private claimed = new Set<string>();
  private running = new Set<string>();
  /** Failed calls wait here until the next message. */
  private failed: Ref[] = [];
  /** Failed in a backlog and tried again at once; a second failure waits for the next message. */
  private retried = new Set<string>();
  /** Built lines a rebuild summarizes again; each old line stays in the view until its new one lands. */
  private redo = new Set<string>();
  /** The messages among `redo`, oldest first. */
  private redoLeaves: number[] = [];
  /** Per source stream, its newest position in the log and how many records came from it. */
  private sources = new Map<string, { at: number; records: number }>();
  /**
   * Why a write failed, once one has. Memory may be ahead of the disk then, so this Chat is done: it
   * takes no more records or work, and the next writer opens a fresh one from the disk.
   */
  damage: Error | null = null;
  private broke!: (error: Error) => void;
  /** Settles with `damage` when a write fails, so waits on this Chat end with it. */
  readonly broken = new Promise<Error>((resolve) => (this.broke = resolve));
  /** Records and the view waiting for the next commit. */
  private pending = emptyBatch();
  /** Commits run one after another, so a view never reaches the disk before what it shows. */
  private committing: Promise<void> = Promise.resolve();
  /** Summaries in flight at once. A lower one starts nothing until fewer run; running ones go on. */
  pool = DEFAULT_POOL;
  /** The line length a new task asks for; `LINE` stays the limit that sends a line back. */
  target = LINE;
  /** The user's time zone, which a task gives its messages' send times in. */
  zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  private constructor(dir: string) {
    this.dir = dir;
  }

  static open(dir: string): Chat {
    fs.mkdirSync(dir, { recursive: true });
    const chat = new Chat(path.resolve(dir));
    chat.lock();
    try {
      chat.load();
    } catch (error) {
      chat.unlock();
      throw error;
    }
    return chat;
  }

  private load(): void {
    for (const m of readLines<Msg>(path.join(this.dir, "main")).sort((a, b) => a.i - b.i)) {
      if (m.i !== this.msgs.length) throw new Error(`log gap at message ${this.msgs.length}`);
      this.msgs.push(m);
      if (m.src) this.track(m.src);
    }
    for (const n of readLines<Node>(path.join(this.dir, "tree"))) this.nodes.set(key([n.l, n.i]), n);
    const file = path.join(this.dir, "view.json");
    if (fs.existsSync(file)) {
      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      [this.view, this.cview] = [saved.view, saved.cview];
      this.redo = new Set(saved.redo ?? []);
      this.redoLeaves = [...this.redo].filter((k) => k.startsWith("0:")).map((k) => Number(k.slice(2))).sort((a, b) => a - b);
    }
    // A crash between a log write and the view save leaves lines to append, never to rebuild.
    for (let i = end(this.view.refs.at(-1) ?? [0, -1]); i < this.msgs.length; i++) {
      this.view.refs.push([0, i]);
      this.cview.refs.push([0, i]);
    }
    // One pass at open to find the work a restart left; after that only queues.
    for (const m of this.msgs) if (!this.built([0, m.i])) this.place(m);
    for (const n of [...this.nodes.values()].sort((a, b) => a.l - b.l)) this.climb([n.l, n.i]);
  }

  /** Apply the plugin's settings: pool and target are positive integers, a target over `LINE` asks for `LINE`, and the settings check the zone. */
  tune({ pool, target, zone }: { pool?: number; target?: number; zone?: string }): void {
    for (const [name, v] of Object.entries({ pool, target })) {
      if (v !== undefined && !(Number.isInteger(v) && v > 0)) throw new Error(`${name} must be a positive whole number, not ${v}`);
    }
    if (pool !== undefined) this.pool = pool;
    if (target !== undefined) this.target = Math.min(target, LINE);
    if (zone !== undefined) this.zone = zone;
  }

  private lock(): void {
    if (OPEN.has(this.dir)) throw new Error(`chat ${this.dir} is already open`);
    const file = path.join(this.dir, "lock");
    const mine = `${process.pid} ${BOOT}`;
    try {
      fs.writeFileSync(file, mine, { flag: "wx" });
    } catch {
      const [owner, boot = ""] = fs.readFileSync(file, "utf8").split(" ");
      const pid = Number(owner);
      let alive = boot === BOOT;
      try {
        if (alive) process.kill(pid, 0);
      } catch {
        alive = false;
      }
      // This pid, but not in OPEN: a lock an earlier process with the same pid left.
      if (alive && pid !== process.pid) throw new Error(`chat ${this.dir} is owned by process ${pid}`);
      fs.writeFileSync(file, mine);
    }
    OPEN.add(this.dir);
  }

  /** Writes what is still queued, then lets the next owner open the chat. */
  async close(): Promise<void> {
    await this.flush().catch(() => {});
    this.unlock();
  }

  private unlock(): void {
    fs.rmSync(path.join(this.dir, "lock"), { force: true });
    OPEN.delete(this.dir);
  }

  /** After a failed write nothing is queued, so a torn line stays the last one. */
  private writable(): void {
    if (this.damage) throw this.damage;
  }

  private queue(part: "main" | "tree", file: string, value: unknown): void {
    this.writable();
    const runs = this.pending[part];
    const last = runs.at(-1);
    const line = JSON.stringify(value) + "\n";
    if (last?.file === file) last.lines += line;
    else runs.push({ file, lines: line });
  }

  /**
   * Commit what is queued: one append per run of one file, the log before the tree that summarizes it, then
   * the view by temp file and rename. A failed write damages the chat for good.
   */
  flush(): Promise<void> {
    const next = this.committing.then(() => this.commit());
    this.committing = next.catch(() => {});
    return next;
  }

  private async commit(): Promise<void> {
    this.writable();
    const { main, tree, view } = this.pending;
    this.pending = emptyBatch();
    // Taken with the batch, so the saved view shows nothing this batch does not write.
    const saved = view ? JSON.stringify({ view: this.view, cview: this.cview, redo: [...this.redo] }) : undefined;
    try {
      for (const { file, lines } of [...main, ...tree]) {
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        await fs.promises.appendFile(file, lines, { flush: true });
      }
      if (saved === undefined) return;
      const tmp = path.join(this.dir, "view.json.tmp");
      await fs.promises.writeFile(tmp, saved, { flush: true });
      await fs.promises.rename(tmp, path.join(this.dir, "view.json"));
    } catch (cause) {
      this.damage = new Error(`memory write failed: ${cause instanceof Error ? cause.message : String(cause)}`);
      this.broke(this.damage);
      throw this.damage;
    }
  }

  get T(): number {
    return this.msgs.length;
  }

  built(r: Ref): boolean {
    return this.nodes.has(key(r));
  }

  /**
   * Append a message (or several, for long text). Returns the new ids. With `src`, a replay of a position
   * a crash cut off skips the records the log already holds from it.
   */
  append(kind: Kind, text: string, date: string, src?: Source): number[] {
    if (!KINDS.includes(kind)) throw new Error(`unknown kind ${kind}`);
    // Memory is ahead of the disk: a replay would skip what never reached it.
    this.writable();
    const ids: number[] = [];
    for (const part of pieces(kind, text)) {
      const n = src ? src.n++ : 0;
      if (src && n < this.logged(src)) continue;
      const m: Msg = { i: this.T, kind, text: part, size: bytes(part), date };
      if (src) m.src = `${src.stream}:${src.at}#${n}`;
      this.queue("main", path.join(this.dir, "main", `${/^\d{4}-\d\d-\d\d/.test(date) ? date.slice(0, 10) : today()}.jsonl`), m);
      if (m.src) this.track(m.src);
      this.msgs.push(m);
      ids.push(m.i);
      this.view.refs.push([0, m.i]);
      this.cview.refs.push([0, m.i]);
      this.place(m);
    }
    // A replay that logged nothing is no new message: failed calls wait for a real one.
    if (ids.length === 0) return ids;
    this.retryFailed();
    this.saw();
    return ids;
  }

  /** The newest position of `stream` in the log: a replay starts there. */
  resumeAt(stream: string): number | undefined {
    return this.sources.get(stream)?.at;
  }

  private logged({ stream, at }: Source): number {
    const p = this.sources.get(stream);
    return !p || p.at < at ? 0 : p.at === at ? p.records : Infinity;
  }

  private track(src: string): void {
    const [, stream, at] = /^(.*):(\d+)#\d+$/.exec(src)!;
    const p = this.sources.get(stream);
    if (p?.at === Number(at)) p.records++;
    else this.sources.set(stream, { at: Number(at), records: 1 });
  }

  private localLine(m: Msg): Pick<Node, "text" | "preview"> | undefined {
    const text = `${m.kind}: ${m.text}`;
    const size = bytes(text);
    if (size <= PREVIEW_BYTES) return { text };
    const command = m.kind === "echo" && m.text.endsWith("\nexit 0") ? this.msgs[m.i - 1] : m;
    if (size > GROUP_RECORD_BYTES || command?.kind !== "tool" || !command.text.startsWith("$ "))
      return size <= LINE ? { text } : undefined;

    const marker = ` …[recall ${m.i}]… `;
    const edge = Math.floor((PREVIEW_BYTES - bytes(marker)) / 2);
    const buf = Buffer.from(text);
    // A cut in the middle of a UTF-8 character must move inward on both ends.
    let head = edge, tail = size - edge;
    while ((buf[head] & 0xc0) === 0x80) head--;
    while ((buf[tail] & 0xc0) === 0x80) tail++;
    return { text: buf.toString("utf8", 0, head) + marker + buf.toString("utf8", tail), preview: true };
  }

  private place(m: Msg): void {
    const line = this.localLine(m);
    if (line) this.addNode([0, m.i], line.text, line.preview);
    else this.unbuilt.push(m.i);
  }

  /**
   * Each new message may trigger one batch: 128 KB down to 64 KB, the compaction view 32 KB down to 16 KB.
   * Also run before a turn renders the view: summaries that landed since the last message make it grow.
   */
  saw(): void {
    const before = this.view.refs.length;
    this.batch(this.view, VIEW_HI, VIEW_LO);
    if (this.view.refs.length < before) this.cview = { refs: [...this.view.refs], shrinking: true };
    this.batch(this.cview, CVIEW_HI, CVIEW_LO);
    this.pending.view = true;
  }

  /**
   * The oldest message or merge not built yet, or now once all are built; batches measure from here. With
   * summaries caught up this is the gist's batch. In a backlog, measured from now, a batch could merge only
   * what is built behind the frontier, and every call would carry the rest; measured from the frontier, a
   * call there sees the view a chat whose summaries kept up had.
   */
  private frontier(): number {
    let f = this.unbuilt[0] ?? this.T;
    for (const r of this.merges) f = Math.min(f, end(r));
    return f;
  }

  /** Once the part of `v` up to the frontier passes `hi`, merge it down to `lo`. */
  private batch(v: View, hi: number, lo: number): void {
    const f = this.frontier();
    const n = v.refs.findIndex((r) => end(r) > f);
    const seen = n < 0 ? v.refs : v.refs.slice(0, n);
    if (!v.shrinking && this.size(seen) <= hi) return;
    const lines = seen.length;
    const shrinking = !this.shrink(seen, lo, f);
    if (seen.length === lines && shrinking === v.shrinking) return;
    v.shrinking = shrinking;
    if (n >= 0) v.refs.splice(0, n, ...seen);
    // A batch `take` runs comes with no message to save it.
    this.pending.view = true;
  }

  /** A backlog: summaries fell behind, and the compaction view is over its cap. */
  private behind(): boolean {
    return this.size(this.cview.refs) > CVIEW_HI;
  }

  /** Merge the most due pairs, measured at `T`, until `refs` fits `target`; false when built parents run out first. */
  private shrink(refs: Ref[], target: number, T: number): boolean {
    let size = this.size(refs);
    while (size > target) {
      const k = pickMerge(refs, T, (r) => this.built(r));
      if (k < 0) return false;
      size -= this.lineBytes(refs[k]) + this.lineBytes(refs[k + 1]);
      mergeAt(refs, k);
      size += this.lineBytes(refs[k]);
    }
    return true;
  }

  line(r: Ref): string {
    const n = this.nodes.get(key(r));
    return `${label(r)}|${n ? n.text.replace(/\n/g, " ") : PENDING}`;
  }

  private lineBytes(r: Ref): number {
    return bytes(this.line(r)) + 1;
  }

  private size(refs: Ref[]): number {
    return refs.reduce((sum, r) => sum + this.lineBytes(r), 0);
  }

  viewLines(): string[] {
    return this.view.refs.map((r) => this.line(r));
  }

  private excerpt(r: Ref): string {
    // When a long message has no summary yet, show both ends so the reader can identify it for recall.
    const text = this.nodes.get(key(r))?.text ?? (r[0] === 0 ? this.zoom(r[1], 1) : PENDING);
    const chars = Array.from(text.replace(/[\r\n]/g, " "));
    const edge = 256;
    const body = chars.length <= 2 * edge
      ? chars.join("")
      : `${chars.slice(0, edge).join("")} …[excerpt, zoom for more]… ${chars.slice(-edge).join("")}`;
    return `${label(r)}|${body}`;
  }

  /** A gap or an excerpt must never enter the saved view or the summarizer's input. */
  partialView(budget: number): string[] {
    const { refs } = this.view;
    const gap = (first: number, last: number) => `[Gap — messages ${first} through ${last} omitted from this view]`;
    let left = budget - bytes(gap(this.T, this.T)) - 1;
    const older: string[] = [];
    const recent: string[] = [];
    const take = (r: Ref, into: string[], limit: number) => {
      const line = this.excerpt(r);
      const size = bytes(line) + 1;
      if (size > limit) return false;
      into.push(line);
      left -= size;
      return true;
    };
    const reserved = Math.ceil(left / 2);
    let i = 0;
    let j = refs.length;
    while (i < j && take(refs[i], older, left - reserved)) i++;
    while (i < j && take(refs[j - 1], recent, left)) j--;
    if (i < j) older.push(gap(start(refs[i]), end(refs[j - 1]) - 1));
    return older.concat(recent.reverse());
  }

  viewBytes(): { view: number; cview: number; lines: number; shrinking: boolean } {
    const { refs, shrinking } = this.view;
    return { view: this.size(refs), cview: this.size(this.cview.refs), lines: refs.length, shrinking };
  }

  /** Every message summarized and nothing queued, running, failed or being rebuilt. */
  idle(): boolean {
    return this.unbuilt.length === 0 && this.merges.length === 0 && this.running.size === 0 && this.failed.length === 0 && this.redo.size === 0;
  }

  /** Nodes waiting for a call, running ones included, for backpressure while importing. */
  backlog(): number {
    return this.unbuilt.length + this.merges.length;
  }

  /** Long messages not summarized yet. */
  get unsummarized(): number {
    return this.unbuilt.length;
  }

  get queuedMerges(): number {
    return this.merges.length;
  }

  /** Lines a rebuild has yet to summarize again. */
  get redoing(): number {
    return this.redo.size;
  }

  get inFlight(): number {
    return this.running.size;
  }

  get failures(): number {
    return this.failed.length;
  }

  /** Failed calls are tried again at the next message. */
  retryFailed(): void {
    this.retried.clear();
    for (const r of this.failed.splice(0)) {
      this.claimed.delete(key(r));
      if (r[0] > 0) this.queueMerge(r);
    }
  }

  private addNode(r: Ref, text: string, preview?: true): void {
    const n: Node = { l: r[0], i: r[1], text, size: bytes(text), preview };
    this.queue("tree", path.join(this.dir, "tree", `${today()}.jsonl`), n);
    this.nodes.set(key(r), n);
    if (r[0] === 0) {
      const k = this.unbuilt.indexOf(r[1]);
      if (k >= 0) this.unbuilt.splice(k, 1);
    }
    if (this.redo.delete(key(r))) {
      if (r[0] === 0) this.redoLeaves.splice(this.redoLeaves.indexOf(r[1]), 1);
      this.pending.view = true;
    }
    this.climb(r);
  }

  /** Once both halves exist, and neither waits to be rebuilt, build the parent: joined when it fits, else as a merge call. */
  private climb([l, i]: Ref): void {
    const a: Ref = [l, i - (i % 2)];
    const b: Ref = [l, a[1] + 1];
    const parent: Ref = [l + 1, a[1] / 2];
    if (!this.built(a) || !this.built(b) || this.redo.has(key(a)) || this.redo.has(key(b))) return;
    if (this.built(parent) && !this.redo.has(key(parent))) return;
    const left = this.nodes.get(key(a))!;
    const right = this.nodes.get(key(b))!;
    const preview = left.preview || right.preview;
    if (left.size + 1 + right.size <= LINE && (!preview || l === 0))
      this.addNode(parent, `${left.text}\n${right.text}`, preview);
    else this.queueMerge(parent);
  }

  private queueMerge(r: Ref): void {
    if (this.claimed.has(key(r))) return;
    this.claimed.add(key(r));
    this.merges.push(r);
  }

  /**
   * The node `take` starts next, slots aside, and its place in `merges` (-1 for a message): messages in
   * their window first, then merges. In a backlog, with the compaction view over its cap, the oldest goes
   * first, so the frontier moves on in order.
   */
  private next(): { ref: Ref; k: number } | undefined {
    if (this.damage) return undefined;
    const i = this.unbuilt.slice(0, this.pool).find((i) => !this.claimed.has(key([0, i])));
    if (this.merges.length > 0 && this.behind()) {
      let k = 0;
      for (let j = 1; j < this.merges.length; j++) if (end(this.merges[j]) < end(this.merges[k])) k = j;
      if (i === undefined || end(this.merges[k]) <= i) return { ref: this.merges[k], k };
    }
    if (i !== undefined) return { ref: [0, i], k: -1 };
    if (this.merges.length > 0) return { ref: this.merges[0], k: 0 };
    const j = this.redoLeaves.slice(0, this.pool).find((i) => !this.claimed.has(key([0, i])));
    return j === undefined ? undefined : { ref: [0, j], k: -1 };
  }

  /** Work `take` could start once a slot is free; a failed claim is not such work until `retryFailed`. */
  canTake(): boolean {
    return this.next() !== undefined;
  }

  /** Next node to build, if a slot is free. */
  take(): Job | undefined {
    if (this.running.size >= this.pool) return;
    // A compaction renders its view here, as a turn does after `saw`; a backlog brings no new message to trim it.
    this.batch(this.cview, CVIEW_HI, CVIEW_LO);
    const next = this.next();
    if (!next) return;
    const r = next.ref;
    if (next.k >= 0) this.merges.splice(next.k, 1);
    this.claimed.add(key(r));
    this.running.add(key(r));
    return { ref: r, prompt: this.compactionPrompt(r) };
  }

  /** On a damaged chat the line is dropped: the fresh chat summarizes its own messages again. */
  done(r: Ref, text: string): void {
    if (this.damage) return;
    if (!this.built(r) || this.redo.has(key(r))) this.addNode(r, text);
    this.running.delete(key(r));
    this.claimed.delete(key(r));
  }

  fail(r: Ref): void {
    this.running.delete(key(r));
    // In a backlog no message comes to retry it, and every batch behind it would wait.
    if (this.behind() && !this.retried.has(key(r))) {
      this.retried.add(key(r));
      this.claimed.delete(key(r));
      if (r[0] > 0) this.queueMerge(r);
      return;
    }
    this.failed.push(r);
  }

  /**
   * Summarize again every line that covers message `from` or later, as new lines are. A message logged as
   * the user's that a script sent becomes work first. The old lines serve the view and the compaction view
   * until their new ones land, so nothing waits on the rebuild. Returns the lines to summarize again.
   */
  async rebuild(from: number): Promise<number> {
    this.writable();
    if (!Number.isInteger(from) || from < 0 || from >= this.T) throw new Error(`no message ${from}: the chat has ${this.T}`);
    // A call running now was asked with a half it would no longer match.
    if (this.running.size > 0) throw new Error(`${this.running.size} summaries are running; pause summaries and try again`);
    const relabeled = this.msgs.filter((m) => m.kind === "user" && isScriptMessage(m.text));
    for (const m of relabeled) m.kind = "work";
    if (relabeled.length > 0) await this.rewriteLog();
    if (this.running.size > 0) throw new Error(`${this.running.size} summaries started meanwhile; pause summaries and try again`);
    for (const r of this.merges.filter((r) => end(r) > from)) {
      this.merges.splice(this.merges.indexOf(r), 1);
      this.claimed.delete(key(r));
    }
    const affected = [...this.nodes.values()].filter((n) => end([n.l, n.i]) > from).sort((x, y) => x.l - y.l);
    const local: Array<{ i: number; text: string; preview?: true }> = [];
    for (const n of affected) {
      const line = n.l === 0 && this.localLine(this.msgs[n.i]);
      if (line) local.push({ i: n.i, ...line });
      if (!line || line.text !== n.text || line.preview !== n.preview) this.redo.add(key([n.l, n.i]));
    }
    this.redoLeaves = [...this.redo].filter((k) => k.startsWith("0:")).map((k) => Number(k.slice(2))).sort((a, b) => a - b);
    for (const { i, text, preview } of local) {
      if (this.redo.has(key([0, i]))) this.addNode([0, i], text, preview);
      else this.climb([0, i]);
    }
    this.pending.view = true;
    await this.flush();
    return this.redo.size;
  }

  /** Rewrite the log files whose records' kinds changed, after what is queued; nothing commits meanwhile. */
  private rewriteLog(): Promise<void> {
    const step = this.committing.then(async () => {
      await this.commit();
      const dir = path.join(this.dir, "main");
      for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl"))) {
        const file = path.join(dir, f);
        let changed = false;
        const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => {
          const m: Msg = JSON.parse(line);
          if (m.kind === this.msgs[m.i].kind) return line;
          changed = true;
          return JSON.stringify({ ...m, kind: this.msgs[m.i].kind });
        });
        if (!changed) continue;
        await fs.promises.writeFile(`${file}.tmp`, lines.map((x) => x + "\n").join(""), { flush: true });
        await fs.promises.rename(`${file}.tmp`, file);
      }
    });
    this.committing = step.catch(() => {});
    return step;
  }

  /** Expand only the previews being summarized, never the surrounding context or later merges. */
  private mergeText(r: Ref): string {
    const node = this.nodes.get(key(r))!;
    if (!node.preview) return node.text.replace(/\n/g, " ");
    const i = start(r);
    if (r[0] === 0) return this.zoom(i, 1);
    return `${this.mergeText([0, i])}\n${this.mergeText([0, i + 1])}`;
  }

  /**
   * [compaction view] [task]: the view ends at the node and stops at the first unbuilt line, or at an old line
   * of the node's own messages that a rebuild is replacing.
   */
  compactionPrompt(r: Ref): string {
    const [s, e] = [start(r), end(r)];
    const limit = r[0] === 0 ? s : e;
    const lines: string[] = [];
    for (const v of this.cview.refs) {
      if (end(v) > limit || !this.built(v) || (start(v) >= s && this.redo.has(key(v)))) break;
      lines.push(this.line(v));
    }
    // The word hint scales as 512 bytes read "about 70 words", to the nearest 10.
    const words = Math.round((this.target * 70) / LINE / 10) * 10;
    const ruler = "-".repeat(this.target);
    let task: string;
    if (r[0] === 0) {
      const m = this.msgs[s];
      task = `Compaction: compress message ${s}, sent ${zonedDate(m.date, this.zone)}, into one line of at
most ${this.target} bytes (about ${words} words), the length of this ruler:
${ruler}
<input>
${m.kind}: ${m.text}
</input>`;
    } else {
      const a: Ref = [r[0] - 1, r[1] * 2];
      const b: Ref = [r[0] - 1, r[1] * 2 + 1];
      task = `Compaction: merge lines ${label(a)} and ${label(b)}, adjacent, of messages sent
${zonedDate(this.msgs[s].date, this.zone)} to ${zonedDate(this.msgs[e - 1].date, this.zone)}, into one line of at
most ${this.target} bytes (about ${words} words), the length of this ruler:
${ruler}
<chat> may hold their messages, ${s} to ${e - 1}, in more detail: take details
of them from there too.
<input>
${label(a)}|${this.mergeText(a)}
${label(b)}|${this.mergeText(b)}
</input>`;
    }
    return `<chat>\n${lines.map((x) => x + "\n").join("")}</chat>\n${task}`;
  }

  /** Open line id+n into the two lines under it; n = 1 gives the message whole. */
  zoom(id: number, n: number): string {
    if (!Number.isInteger(id) || !Number.isInteger(n) || n < 1 || (n & (n - 1)) !== 0 || id % n !== 0 || id < 0 || id + n > this.T) {
      throw new Error(`no line ${id}+${n}: n must be a power of 2 and id a multiple of n, within the ${this.T} messages`);
    }
    if (n === 1) return `${this.msgs[id].kind}: ${this.msgs[id].text}`;
    const l = Math.log2(n) - 1;
    const j = (id / n) * 2;
    return `${this.line([l, j])}\n${this.line([l, j + 1])}`;
  }

  date(id: number): string {
    const m = this.msgs[id];
    if (!m) throw new Error(`no message ${id}: the chat has ${this.T}`);
    return m.date;
  }
}
