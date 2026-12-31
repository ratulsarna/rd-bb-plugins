// Lightweight in-memory index of threads that currently have active alerting
// pins. Seeded once from KV at boot and kept current on pin/unpin and thread
// archive/delete/unarchive events, so the 30 s pin-alerts tick never scans
// historical state:pins:* KV keys or leaks archived threads into threads.list.

import type { Pin, PinnedThread } from "./core/pins";
import { eachLimited } from "./server/cache";

export interface ThreadLifecycleRow {
  id: string;
  title?: string | null;
  titleFallback?: string | null;
  archivedAt: number | null;
  deletedAt: number | null;
}

export class PinAlertIndex {
  private readonly active = new Map<string, string | undefined>();
  private readonly touchedBeforeSeed = new Set<string>();
  /** Per-thread monotonic mutation counter used to reject stale listThreads snapshots. */
  private readonly generations = new Map<string, number>();
  /** Per-thread monotonic lifecycle counter bumped only on archive/delete/unarchive events. */
  private readonly lifecycle = new Map<string, number>();
  private seeded = false;

  get size(): number {
    return this.active.size;
  }

  isSeeded(): boolean {
    return this.seeded;
  }

  has(threadId: string): boolean {
    return this.active.has(threadId);
  }

  threadIds(): string[] {
    return [...this.active.keys()];
  }

  titleOf(threadId: string): string | undefined {
    return this.active.get(threadId);
  }

  generationOf(threadId: string): number {
    return this.generations.get(threadId) ?? 0;
  }

  /** Bumps a thread's membership generation counter. */
  bumpGeneration(threadId: string): number {
    const next = this.generationOf(threadId) + 1;
    this.generations.set(threadId, next);
    return next;
  }

  lifecycleOf(threadId: string): number {
    return this.lifecycle.get(threadId) ?? 0;
  }

  /** Bumps a thread's lifecycle counter (archive, delete, unarchive only; never writePins). */
  beginLifecycle(threadId: string): number {
    const next = this.lifecycleOf(threadId) + 1;
    this.lifecycle.set(threadId, next);
    return next;
  }

  mark(threadId: string, title?: string): void {
    const prev = this.active.get(threadId);
    this.active.set(threadId, title ?? prev);
    this.bumpGeneration(threadId);
    if (!this.seeded) this.touchedBeforeSeed.add(threadId);
  }

  /** Updates cached title only if the thread is still present; never resurrects a removed thread. */
  setTitleIfPresent(threadId: string, title: string): void {
    if (!this.active.has(threadId)) return;
    this.active.set(threadId, title);
  }

  remove(threadId: string): void {
    this.active.delete(threadId);
    this.bumpGeneration(threadId);
    if (!this.seeded) this.touchedBeforeSeed.add(threadId);
  }

  sync(threadId: string, pins: readonly Pin[], title?: string): void {
    if (pins.some((p) => Boolean(p.alert))) this.mark(threadId, title);
    else this.remove(threadId);
  }

  /** Forces the next tick to re-seed from KV (used if an unarchive read fails transiently). */
  invalidateSeed(): void {
    this.seeded = false;
  }

  /** Applies the one-time boot snapshot without overwriting mutations that happened while seeding ran. */
  seedFrom(threads: readonly PinnedThread[]): void {
    for (const t of threads) {
      if (this.touchedBeforeSeed.has(t.threadId)) continue;
      if (t.pins.some((p) => Boolean(p.alert))) this.active.set(t.threadId, t.title);
    }
    this.seeded = true;
    this.touchedBeforeSeed.clear();
  }
}

/**
 * Handles a thread.archived or thread.deleted lifecycle event: removes the thread immediately,
 * and queues a serialized removal behind any in-flight writePins that becomes a no-op if a newer
 * lifecycle event (such as thread.unarchived) supersedes it.
 */
export function syncArchivedThread(opts: {
  index: PinAlertIndex;
  threadId: string;
  withLock: <T>(threadId: string, fn: () => Promise<T>) => Promise<T>;
}): Promise<void> {
  const { index, threadId, withLock } = opts;
  const epoch = index.beginLifecycle(threadId);
  index.remove(threadId);
  return withLock(threadId, async () => {
    if (index.lifecycleOf(threadId) !== epoch) return;
    index.remove(threadId);
  });
}

/**
 * Handles a thread.unarchived lifecycle event without allowing a slow KV read to resurrect
 * a thread that was subsequently archived or deleted, and without letting an earlier queued
 * archive removal cancel this unarchive.
 */
export function syncUnarchivedThread(opts: {
  index: PinAlertIndex;
  threadId: string;
  title?: string;
  withLock: <T>(threadId: string, fn: () => Promise<T>) => Promise<T>;
  readPins: (threadId: string) => Promise<Pin[]>;
  onError?: (threadId: string, error: unknown) => void;
}): Promise<void> {
  const { index, threadId, title, withLock, readPins, onError } = opts;
  const epoch = index.beginLifecycle(threadId);
  return withLock(threadId, async () => {
    if (index.lifecycleOf(threadId) !== epoch) return;
    let pins: Pin[];
    try {
      pins = await readPins(threadId);
    } catch (error) {
      // Transient KV failure: ask the next tick to re-seed rather than dropping alerts forever.
      if (index.lifecycleOf(threadId) === epoch) index.invalidateSeed();
      onError?.(threadId, error);
      return;
    }
    if (index.lifecycleOf(threadId) !== epoch) return;
    index.sync(threadId, pins, title);
  });
}

export interface PinAlertTickDeps {
  index: PinAlertIndex;
  seedAllPins: () => Promise<PinnedThread[]>;
  listThreads: (threadIds: string[]) => Promise<readonly ThreadLifecycleRow[]>;
  checkThread: (threadId: string, title: string | undefined, signal?: AbortSignal) => Promise<void>;
  concurrency?: number;
  onError?: (threadId: string, error: unknown) => void;
  onSeedError?: (error: unknown) => void;
}

/**
 * Runs one pin-alerts sweep:
 * - On the first tick (or after a failed boot seed), seeds the index from `seedAllPins()`.
 *   If seeding throws, `isSeeded()` stays false so the next tick retries cleanly.
 * - When no threads have active alerting pins, exits immediately with zero KV/SDK calls.
 * - Otherwise verifies only the indexed threads are still open, prunes archived/deleted ones
 *   without resurrecting threads removed mid-flight, and checks their alerts with bounded concurrency.
 * Returns the number of open alerting threads scheduled for checking.
 */
export async function runPinAlertTick(deps: PinAlertTickDeps, signal?: AbortSignal): Promise<number> {
  const { index } = deps;
  if (!index.isSeeded()) {
    try {
      const threads = await deps.seedAllPins();
      if (signal?.aborted) return 0;
      index.seedFrom(threads);
    } catch (e) {
      deps.onSeedError?.(e);
      // Leave seeded=false so the next tick retries; still check any threads already tracked live.
    }
  }
  const ids = index.threadIds();
  if (!ids.length) return 0;

  const open = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 200) {
    if (signal?.aborted) return 0;
    const batch = ids.slice(i, i + 200);
    const genBefore = new Map(batch.map((id) => [id, index.generationOf(id)]));
    const rows = await deps.listThreads(batch).catch(() => null);
    if (rows === null) {
      // Transient SDK error: keep still-present indexed threads and try checking with cached titles.
      for (const id of batch) {
        if (index.has(id)) open.set(id, index.titleOf(id) ?? "a thread");
      }
      continue;
    }
    const seen = new Set<string>();
    for (const row of rows) {
      seen.add(row.id);
      if (row.archivedAt !== null || row.deletedAt !== null) {
        if (index.generationOf(row.id) === genBefore.get(row.id)) index.remove(row.id);
        continue;
      }
      // Never resurrect a thread removed (archived, deleted, or unpinned) while listThreads awaited.
      if (!index.has(row.id)) continue;
      const title = row.title?.trim() || row.titleFallback?.trim() || index.titleOf(row.id) || "Untitled thread";
      index.setTitleIfPresent(row.id, title);
      open.set(row.id, title);
    }
    // Threads omitted by threads.list (deleted or unknown) leave the active index unless mutated in flight.
    for (const id of batch) {
      if (!seen.has(id) && index.generationOf(id) === genBefore.get(id)) index.remove(id);
    }
  }

  const due = [...open.entries()].filter(([id]) => index.has(id));
  if (!due.length || signal?.aborted) return 0;
  await eachLimited(
    due,
    Math.max(1, deps.concurrency ?? 1),
    async ([threadId, title]) => {
      if (signal?.aborted || !index.has(threadId)) return;
      await deps.checkThread(threadId, title, signal).catch((e: unknown) => deps.onError?.(threadId, e));
    },
    signal,
  );
  return due.length;
}
