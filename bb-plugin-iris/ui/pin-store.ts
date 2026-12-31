// The pinned cards of each thread: read once, cached briefly, and announced to every card and pane.
// A change from anywhere (a card's pin button, the agent's iris_pin, `bb iris pin`, another device)
// arrives as a realtime signal; a window coming back into focus reads again too.
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { LruMap } from "../core/lru";
import { cardTitle, pinId, type Pin, type PinnedThread } from "../core/pins";
import type { PinsContract } from "../shared/pins-rpc";

export type { Pin, PinnedThread };

type Rpc = ReturnType<typeof useRpc<PinsContract>>;
// One read per thread however many cards and panes ask, and every subscriber hears a change.
const FRESH_MS = 30_000;
// Bounded: a long session visits many threads, and a thread's pins carry whole card sources.
const cache = new LruMap<string, { at: number; pins: Promise<Pin[]> }>(50);

function read(rpc: Rpc, threadId: string, fresh = false): Promise<Pin[]> {
  const hit = cache.get(threadId);
  // Fresh reads asked within a moment of each other (every card hears the same signal or focus) share one.
  if (hit && performance.now() - hit.at < (fresh ? 1_000 : FRESH_MS)) return hit.pins;
  const pins = rpc.call("pins.list", { threadId }).then((r) => r.pins);
  // A failed read is never remembered: the next card or focus asks again.
  pins.catch(() => cache.delete(threadId));
  cache.set(threadId, { at: performance.now(), pins });
  return pins;
}

/**
 * Who listens to each thread's pins. Every card in a thread mounts usePins, so one signal (a
 * realtime change, the window's focus) must cost one read and one update per card, not one per
 * card per card: only the thread's first subscriber, its leader, answers signals, and it hands the
 * result to everyone. A thread's subscribers hear only pins that changed.
 */
export class PinHub {
  private threads = new Map<string, { subs: Map<symbol, (pins: Pin[]) => void>; last: Pin[] | undefined }>();

  /** Adds a subscriber; returns its token. */
  join(threadId: string, fn: (pins: Pin[]) => void): symbol {
    const token = Symbol(threadId);
    let t = this.threads.get(threadId);
    if (!t) this.threads.set(threadId, (t = { subs: new Map(), last: undefined }));
    t.subs.set(token, fn);
    return token;
  }

  leave(threadId: string, token: symbol) {
    const t = this.threads.get(threadId);
    if (!t) return;
    t.subs.delete(token);
    if (!t.subs.size) this.threads.delete(threadId);
  }

  /** The subscriber that answers this thread's signals: the oldest one still mounted. */
  isLeader(threadId: string, token: symbol): boolean {
    const t = this.threads.get(threadId);
    return t !== undefined && t.subs.keys().next().value === token;
  }

  /** Threads anyone listens to, for a focus refresh. */
  threadIds(): string[] {
    return [...this.threads.keys()];
  }

  subscribers(threadId: string): number {
    return this.threads.get(threadId)?.subs.size ?? 0;
  }

  /** Hands the thread's pins to each subscriber once; the same list again is not news. */
  announce(threadId: string, pins: Pin[]) {
    const t = this.threads.get(threadId);
    if (!t || t.last === pins) return;
    t.last = pins;
    for (const fn of [...t.subs.values()]) fn(pins);
  }
}

const hub = new PinHub();

function announce(threadId: string, pins: Pin[]) {
  cache.set(threadId, { at: performance.now(), pins: Promise.resolve(pins) });
  hub.announce(threadId, pins);
}

/** The rpc each listened thread reads through, kept by its subscribers for the focus refresh. */
const rpcs = new Map<string, Rpc>();
if (typeof window !== "undefined") {
  // One focus listener for the page: one fresh read per listened thread, shared by all its cards.
  addEventListener("focus", () => {
    for (const threadId of hub.threadIds()) {
      const rpc = rpcs.get(threadId);
      if (rpc) void read(rpc, threadId, true).then((p) => announce(threadId, p), () => undefined);
    }
  });
}

/** Reads the thread's pins again after a change and tells every card; a failed read waits for the next signal. */
async function refresh(rpc: Rpc, threadId: string): Promise<void> {
  cache.delete(threadId);
  try {
    announce(threadId, await read(rpc, threadId, true));
  } catch {
    // The change itself went through; the server's "iris-pins" signal brings the list.
  }
}

/** The person pins a card from its toolbar: its id comes from its title and source, so the same card toggles. */
export const personPinId = (source: string) => pinId(cardTitle(source, ""), source);

export async function pinFromCard(rpc: Rpc, threadId: string, source: string, file?: string) {
  // A file card pins its file, not a copy: the pin follows it and stays a card from a file.
  const what = file ? { file } : { id: personPinId(source), source };
  const r = await rpc.call("pins.set", { threadId, ...what, by: "person" }).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
  if (!r.ok) {
    toast.error(r.error.split("\n")[0] || "Couldn't pin this card");
    return;
  }
  await refresh(rpc, threadId);
  toast.success("Pinned beside the conversation");
}

export async function unpin(rpc: Rpc, threadId: string, id: string) {
  const r = await rpc.call("pins.remove", { threadId, id }).catch(() => null);
  if (!r) {
    toast.error("Couldn't unpin this card");
    return;
  }
  await refresh(rpc, threadId);
  toast.success("Unpinned");
}

/** The person dismisses a pin's alert, or every alert in the thread without an id. */
export async function ackAlert(rpc: Rpc, threadId: string, id?: string) {
  const r = await rpc.call("pins.ack", { threadId, ...(id ? { id } : {}) }).catch(() => null);
  if (!r) {
    toast.error("Couldn't dismiss the alert");
    return;
  }
  await refresh(rpc, threadId);
}

/** The thread's pins, kept current: undefined while the first read runs. */
export function usePins(threadId: string | null): Pin[] | undefined {
  const rpc = useRpc<PinsContract>();
  const [pins, setPins] = useState<Pin[] | undefined>(undefined);
  const token = useRef<symbol | null>(null);
  useRealtime("iris-pins", (payload) => {
    const id = (payload as { threadId?: unknown } | null)?.threadId;
    if (!id || id !== threadId || !token.current || !hub.isLeader(threadId, token.current)) return;
    // Only the leader hears it, so every signal reads the server: a second change right after a first is never missed.
    cache.delete(threadId);
    void read(rpc, threadId, true).then((p) => announce(threadId, p), () => undefined);
  });
  useEffect(() => {
    setPins(undefined);
    if (!threadId) return;
    let live = true;
    const me = hub.join(threadId, (p) => live && setPins(p));
    token.current = me;
    rpcs.set(threadId, rpc);
    // A late subscriber reads the cached list; it may already be what the others hold.
    void read(rpc, threadId).then((p) => live && setPins(p), () => undefined);
    return () => {
      live = false;
      if (token.current === me) token.current = null;
      hub.leave(threadId, me);
      if (!hub.subscribers(threadId)) rpcs.delete(threadId);
    };
  }, [rpc, threadId]);
  return pins;
}

// ---------- every thread's pins, for bb's home page ----------

/** Every open thread with pins, newest first, kept current by the same signals; undefined while the first read runs. */
export function useAllPins(): PinnedThread[] | undefined {
  const rpc = useRpc<PinsContract>();
  const [threads, setThreads] = useState<PinnedThread[] | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const load = useRef<() => void>(() => undefined);
  load.current = () => {
    void rpc.call("pins.all", {}).then(
      (r) => setThreads(r.threads),
      // A failed read keeps what shows; the next signal or focus reads again.
      () => setThreads((prev) => prev ?? []),
    );
  };
  // A pin changing in any thread reads the list again, once for a burst of changes.
  useRealtime("iris-pins", () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => load.current(), 300);
  });
  useEffect(() => {
    load.current();
    const again = () => load.current();
    addEventListener("focus", again);
    return () => {
      removeEventListener("focus", again);
      clearTimeout(timer.current);
    };
  }, [rpc]);
  return threads;
}
