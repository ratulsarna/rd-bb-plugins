// A small least-recently-used map. The page keeps screenshots and photos as base64 data URLs,
// some of them megabytes each; a long session would otherwise hold every one it ever showed.

export class LruMap<K, V> {
  private readonly map = new Map<K, V>();
  private readonly weights = new Map<K, number>();
  private total = 0;

  /**
   * @param maxEntries the most entries kept
   * @param maxWeight the most total weight kept (bytes, say), counted from setWeight
   */
  constructor(
    private readonly maxEntries: number,
    private readonly maxWeight = Infinity,
  ) {}

  get size(): number {
    return this.map.size;
  }

  get weight(): number {
    return this.total;
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  /** Reads an entry and marks it most recently used. */
  get(key: K): V | undefined {
    if (!this.map.has(key)) return undefined;
    const v = this.map.get(key) as V;
    this.map.delete(key);
    this.map.set(key, v);
    return v;
  }

  /** Reads an entry without touching its place. */
  peek(key: K): V | undefined {
    return this.map.get(key);
  }

  set(key: K, value: V): this {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    this.evict(key);
    return this;
  }

  /** The entry's weight, known only later (a read that resolved). Evicts older entries over the budget. */
  setWeight(key: K, weight: number): void {
    if (!this.map.has(key)) return;
    this.total += weight - (this.weights.get(key) ?? 0);
    this.weights.set(key, weight);
    this.evict(key);
  }

  delete(key: K): boolean {
    this.total -= this.weights.get(key) ?? 0;
    this.weights.delete(key);
    return this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
    this.weights.clear();
    this.total = 0;
  }

  keys(): IterableIterator<K> {
    return this.map.keys();
  }

  /** Drops the least recently used entries until both limits hold; `keep` (the newest) always stays. */
  private evict(keep: K) {
    for (const k of this.map.keys()) {
      if (this.map.size <= this.maxEntries && this.total <= this.maxWeight) return;
      if (k === keep) continue;
      this.delete(k);
    }
  }
}
