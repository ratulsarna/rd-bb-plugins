// Which threads learn how much Iris. bb's configure callback is synchronous and its context
// carries no visibility, so a small cache of thread visibility is filled from bb's thread events,
// one list read at load and a read for any thread configure meets that the cache does not know.
// While a thread's visibility is unknown it counts as visible, as before this cache existed.
import type { BbPluginApi } from "@get-bb/plugin-sdk";

/** How much a thread learns: nothing, the short report set, or all of Iris. */
export type Reach = "none" | "reports" | "full";

/** The workers setting: what visible child threads learn. */
export type Workers = "off" | "reports" | "full";

export type Visibility = "visible" | "hidden";

/** Which threads learn Iris; read on every thread start, so a settings change applies to the next one. */
export interface Rollout {
  workers: Workers;
  trialOnly: boolean;
  skipPlugins: Set<string>;
}

/** The workers setting as stored: an older boolean true means full, false or unset the default. */
export function workersOf(value: unknown): Workers {
  if (value === true || value === "full") return "full";
  if (value === "off") return "off";
  return "reports";
}

/** What configure reads of a thread. */
export interface ReachContext {
  thread: { id: string; parentThreadId: string | null };
  origin: { pluginId: string | null };
  pluginMetadata?: { readonly [key: string]: unknown };
}

/**
 * The rule, in order: trial rollout keeps out everything but trial threads; Iris metadata decides
 * when it says so (audience "agent" learns nothing; trial and audience "person" learn it all);
 * threads of skipped plugins and hidden threads learn nothing; a top-level thread learns it all;
 * a visible child learns what the workers setting says. Unknown visibility counts as visible.
 * Visibility is asked for only when the rule gets to it, so a lookup (and its read) is skipped
 * for threads the rest of the rule settles.
 */
export function reachFor(context: ReachContext, rollout: Rollout, visibility: Visibility | undefined | (() => Visibility | undefined)): Reach {
  const meta = context.pluginMetadata ?? {};
  const trial = meta.iris === "trial";
  if (rollout.trialOnly && !trial) return "none";
  if (meta.audience === "agent") return "none";
  if (trial || meta.audience === "person") return "full";
  if (context.origin.pluginId !== null && rollout.skipPlugins.has(context.origin.pluginId)) return "none";
  if ((typeof visibility === "function" ? visibility() : visibility) === "hidden") return "none";
  if (context.thread.parentThreadId === null) return "full";
  return rollout.workers === "off" ? "none" : rollout.workers;
}

/** The part of a bb thread record the cache keeps. */
interface ThreadLike {
  id: string;
  visibility?: unknown;
  archivedAt?: number | null;
  deletedAt?: number | null;
}

const MAX_THREADS = 5_000;
const PREFILL_PAGES = 4;
const PAGE = 250;

export interface VisibilityCache {
  /** The thread's visibility; a thread the cache doesn't know takes a hidden parent's. Unknown: undefined, and a read starts. */
  visibilityOf(threadId: string, parentThreadId: string | null): Visibility | undefined;
  /** Record what a bb thread record says; with `readAt`, only if nothing newer was noted since that stamp. */
  note(thread: ThreadLike, readAt?: number): void;
  forget(threadId: string): void;
  /** A stamp to pass back to note() for a read started now. */
  stamp(): number;
  /** Reads still running, for tests. */
  pending(): Promise<void>;
  size(): number;
}

export function createVisibilityCache(read: (threadId: string) => Promise<ThreadLike>, max = MAX_THREADS): VisibilityCache {
  // Each entry carries the stamp it was noted at; an inherited one is a guess its own record replaces.
  const known = new Map<string, { visibility: Visibility; at: number; inherited?: true }>();
  const reading = new Map<string, Promise<void>>();
  let clock = 0;

  function set(id: string, entry: { visibility: Visibility; at: number; inherited?: true }) {
    known.delete(id);
    known.set(id, entry);
    // Oldest first out: a Map iterates in insertion order and a noted thread moves to the end.
    while (known.size > max) known.delete(known.keys().next().value as string);
  }

  function note(thread: ThreadLike, readAt?: number) {
    if (thread.visibility !== "visible" && thread.visibility !== "hidden") return;
    const was = known.get(thread.id);
    // A read that started before a newer event noted this thread is older news: keep the event's.
    if (readAt !== undefined && was && !was.inherited && was.at > readAt) return;
    set(thread.id, { visibility: thread.visibility, at: ++clock });
  }

  function request(threadId: string) {
    if (reading.has(threadId)) return;
    const at = clock;
    const p = Promise.resolve()
      .then(() => read(threadId))
      .then((t) => note(t, at), () => undefined)
      .finally(() => reading.delete(threadId));
    reading.set(threadId, p);
  }

  return {
    visibilityOf(threadId, parentThreadId) {
      const own = known.get(threadId);
      if (own && !own.inherited) return own.visibility;
      request(threadId);
      if (own) return own.visibility;
      // Children inherit their parent's visibility, so a hidden parent's unknown child is hidden,
      // and stays so for its own children until its record arrives.
      if (parentThreadId !== null && known.get(parentThreadId)?.visibility === "hidden") {
        set(threadId, { visibility: "hidden", at: clock, inherited: true });
        return "hidden";
      }
      return undefined;
    },
    note,
    forget: (threadId) => void known.delete(threadId),
    stamp: () => clock,
    pending: async () => void (await Promise.all([...reading.values()])),
    size: () => known.size,
  };
}

/**
 * The cache wired to bb: thread events keep it current (a thread's record carries its visibility,
 * which can change), and a background service reads the open threads once at load. Nothing here
 * throws into bb: an event bb doesn't know is skipped and a failed read leaves the thread unknown.
 */
export function watchVisibility(bb: BbPluginApi): VisibilityCache {
  const cache = createVisibilityCache((threadId) => bb.sdk.threads.get({ threadId }) as Promise<ThreadLike>);
  const on = (event: string, fn: (payload: { thread: ThreadLike }) => void) => {
    try {
      (bb.events?.on as ((e: string, h: (p: { thread: ThreadLike }) => void) => void) | undefined)?.(event, (payload) => {
        if (payload?.thread?.id) fn(payload);
      });
    } catch {
      // An older bb without this event: the other events and the reads still fill the cache.
    }
  };
  for (const event of ["thread.created", "thread.active", "thread.idle", "thread.failed", "thread.unarchived", "experimental_thread.events", "experimental_thread.parentChanged"]) {
    on(event, ({ thread }) => cache.note(thread));
  }
  for (const event of ["thread.archived", "thread.deleted"]) on(event, ({ thread }) => cache.forget(thread.id));

  bb.background?.service?.("thread-visibility", {
    async start(signal: AbortSignal) {
      const readAt = cache.stamp();
      for (let page = 0; page < PREFILL_PAGES && !signal.aborted; page++) {
        const rows = (await bb.sdk.threads.list({ includeHidden: true, archived: false, limit: PAGE, offset: page * PAGE, signal }).catch(() => [])) as ThreadLike[];
        for (const row of rows) if (!row.archivedAt && !row.deletedAt) cache.note(row, readAt);
        if (rows.length < PAGE) break;
      }
      // Stay up until bb stops the plugin, as its other services do.
      await new Promise<void>((resolve) => (signal.aborted ? resolve() : signal.addEventListener("abort", () => resolve(), { once: true })));
    },
  });
  return cache;
}
