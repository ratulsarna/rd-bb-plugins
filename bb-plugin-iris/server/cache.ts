// Modified for Ratul's Iris fork. See NOTICE.
// Small bounded caches the server shares. Every map that grows with threads, files or answers
// goes through one of these, so a long-running bb never accumulates entries it will not read again.

/** A map that holds at most `max` entries and drops the one used longest ago. A read counts as use. */
export class Lru<K, V> {
  private map = new Map<K, V>();
  constructor(readonly max: number) {}
  get size(): number {
    return this.map.size;
  }
  has(key: K): boolean {
    return this.map.has(key);
  }
  get(key: K): V | undefined {
    if (!this.map.has(key)) return undefined;
    const value = this.map.get(key) as V;
    // Map keeps insertion order: moving the entry to the end makes the first one the oldest.
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }
  /** The value without counting it as use. */
  peek(key: K): V | undefined {
    return this.map.get(key);
  }
  set(key: K, value: V): this {
    this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value as K);
    return this;
  }
  delete(key: K): boolean {
    return this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
  keys(): IterableIterator<K> {
    return this.map.keys();
  }
}

/**
 * Answers kept for a short time and shared while in flight: two callers asking at once get one
 * promise, a caller within `ttlMs` gets the same answer, and a rejected promise or an answer
 * `keep` refuses (an error result) is never served again.
 */
export class TtlCache<V> {
  private lru: Lru<string, { at: number; settled: boolean; value: Promise<V> }>;
  constructor(
    max: number,
    private now: () => number = Date.now,
  ) {
    this.lru = new Lru(max);
  }
  get size(): number {
    return this.lru.size;
  }
  get(key: string, ttlMs: number, run: () => Promise<V>, keep: (value: V) => boolean = () => true): Promise<V> {
    const hit = this.lru.get(key);
    // Shared while in flight however long it takes; fresh for ttlMs once it answers.
    if (hit && (!hit.settled || this.now() - hit.at < ttlMs)) return hit.value;
    const value = run();
    if (ttlMs <= 0) return value;
    const entry = { at: this.now(), settled: false, value };
    this.lru.set(key, entry);
    const drop = () => {
      if (this.lru.peek(key) === entry) this.lru.delete(key);
    };
    value.then((v) => {
      entry.settled = true;
      if (!keep(v)) drop();
      // Fresh from now: a slow answer still gets its whole time to live.
      else entry.at = this.now();
    }, drop);
    return value;
  }
  delete(key: string): void {
    this.lru.delete(key);
  }
  clear(): void {
    this.lru.clear();
  }
}

/** Runs `fn` over `items` with at most `limit` running at once, in order of start. */
export async function eachLimited<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>, signal?: AbortSignal): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !signal?.aborted) {
      const item = items[next++];
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** A value's size as bb stores it: UTF-8 bytes of its JSON. */
export const jsonBytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");

/** bb's KV rows hold at most 256 KB; Iris keeps its own rows under this, with room to spare. */
export const MAX_KV_BYTES = 240 * 1024;
