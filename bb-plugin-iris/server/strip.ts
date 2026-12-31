// Modified for Ratul's Iris fork. See NOTICE.
// The media strip's server half: a reply's text, read by its message seq (bb gives the strip slot
// ids, not text), turned into the image and video files it links, each with a URL the browser
// streams from. Files go through the same resolver and preview leases as Image and the players
// (files.ts), so the strip reads nothing a card couldn't.
//
// Reading a message makes bb build the thread's conversation, so reads are few: one thread's reads
// run one at a time, each read takes the messages around it too (bb's limit, 20 each side), and
// every settled message's links are remembered by id, so a screenful of replies costs one read.
import { KeyedQueue } from "../shared/keyed-queue";
import path from "node:path";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { mediaLinks, pathsInCards, type MediaLink } from "../core/media-links";
import type { MessageMediaResult, StripItem } from "../shared/rpc";
import { Lru } from "./cache";
import type { Files } from "./files";

/** Statuses in which the thread's latest reply may still be changing. */
const RUNNING = new Set(["active", "starting", "pending", "stopping"]);
/** Messages bb returns on each side of the one asked for (THREAD_MESSAGE_CONTEXT_LIMIT). */
export const NEIGHBORS = 20;

type Row = { id: string; role: "assistant" | "user"; text: string };
type Links = { links: MediaLink[]; settled: boolean };

export function createStrip(deps: { bb: BbPluginApi; files: Files; enabled: () => boolean }) {
  const { bb, files } = deps;
  /** Settled messages' links by thread and message id: each message's text is read once. */
  const settled = new Lru<string, Links>(2000);
  const queue = new KeyedQueue();
  const key = (threadId: string, messageId: string) => `${threadId}\0${messageId}`;

  /** A path as the thread's own roots name it, so a card's path and a reply's link to one file match. */
  async function normalizer(threadId: string): Promise<(p: string) => string> {
    let ws: string | null = null;
    try {
      ws = (await files.threadRoots(threadId)).workspace?.path ?? null;
    } catch {
      ws = null;
    }
    return (p: string) => {
      if (ws && path.isAbsolute(p)) {
        const rel = path.relative(ws, p);
        if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) return rel.split(path.sep).join("/");
      }
      return p;
    };
  }

  async function linksOfRow(threadId: string, row: Row, norm: (p: string) => string): Promise<MediaLink[]> {
    if (row.role !== "assistant") return [];
    const shown = new Set<string>();
    for (const p of pathsInCards(row.id, row.text)) {
      shown.add(p);
      shown.add(norm(await files.storageRelative(threadId, p)));
    }
    const out: MediaLink[] = [];
    for (const l of mediaLinks(row.text)) {
      if (shown.has(l.path) || shown.has(norm(await files.storageRelative(threadId, l.path)))) continue;
      out.push(l);
    }
    return out;
  }

  async function readLinks(threadId: string, messageId: string, seq: number): Promise<Links> {
    const hit = settled.get(key(threadId, messageId));
    if (hit) return hit;
    // The thread's status on both sides of the read: a reply that finishes or a turn that starts
    // meanwhile reads as still running and is asked for again, never cached cut off.
    const isRunning = async () => {
      const t = (await bb.sdk.threads.get({ threadId })) as { status?: unknown; runtime?: { status?: unknown } };
      return RUNNING.has(String(t.runtime?.status ?? t.status ?? ""));
    };
    const before = await isRunning();
    const r = await bb.sdk.threads.message({ threadId, seq, before: NEIGHBORS, after: NEIGHBORS });
    // And after: a turn that starts between the reads counts too.
    const running = before || (await isRunning());
    const norm = await normalizer(threadId);
    const rows: Row[] = [...r.before, r.message, ...r.after].map((m) => ({ id: m.id, role: m.role, text: m.text }));
    // Every message but the thread's last is final; the last is final once the thread rests.
    const last = r.after.length ? r.after[r.after.length - 1].id : r.message.id;
    let answer: Links = { links: [], settled: false };
    for (const row of rows) {
      const final = row.id !== last || !running;
      const k = key(threadId, row.id);
      if (row.id !== messageId && (!final || settled.peek(k))) continue;
      const l: Links = { links: await linksOfRow(threadId, row, norm), settled: final };
      if (final) settled.set(k, l);
      if (row.id === messageId) answer = l;
    }
    // The seq names another message (a stale strip after a rewind): nothing now, ask again later.
    return rows.some((row) => row.id === messageId) ? answer : { links: [], settled: false };
  }

  /** The reply's linked media with stream URLs. A file outside the thread's roots, or one bb can't lease, is left out. */
  async function messageMedia(threadId: string, messageId: string, seq: number): Promise<MessageMediaResult> {
    if (!deps.enabled()) return { ok: true, items: [], settled: true, expiresAtMs: null };
    let l: Links;
    try {
      l = settled.get(key(threadId, messageId)) ?? (await queue.run(threadId, () => readLinks(threadId, messageId, seq)));
    } catch (cause) {
      return { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
    }
    const items: StripItem[] = [];
    let expiresAtMs: number | null = null;
    for (const link of l.links) {
      const where = await files.resolvePath(threadId, link.path);
      if (!where.ok || path.resolve(where.target) === path.resolve(where.root.path)) continue;
      try {
        // One lease per root, cached by files.ts, so twelve tiles cost one lease.
        const lease = await files.leaseRoot(where.root);
        const url = `${lease.baseUrl}/${path.relative(where.root.path, where.target).split(path.sep).map(encodeURIComponent).join("/")}`;
        expiresAtMs = expiresAtMs === null ? lease.expiresAtMs : Math.min(expiresAtMs, lease.expiresAtMs);
        items.push({ path: link.path, kind: link.kind, url });
      } catch {
        // No lease: no tile, rather than reading the file whole into the page.
      }
    }
    return { ok: true, items, settled: l.settled, expiresAtMs };
  }

  return { messageMedia };
}

export type Strip = ReturnType<typeof createStrip>;
