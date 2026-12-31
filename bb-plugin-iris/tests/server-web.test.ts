// Modified for Ratul's Iris fork. See NOTICE.
import { KeyedQueue } from "../shared/keyed-queue";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { Gate, MAX_QUEUED, WEB_MIGRATIONS, WebError, createWebSource } from "../web-source";
import { USER_AGENT } from "../core/web";
import { Lru, TtlCache } from "../server/cache";
import { deferred } from "./server-fake";

describe("web gate", () => {
  it("never runs more than its share at once under a burst", async () => {
    const gate = new Gate({ concurrent: 2, gapMs: 0, perHour: 1000 }, Date.now);
    let active = 0;
    let most = 0;
    const job = (ms: number) => async () => {
      active++;
      most = Math.max(most, active);
      await new Promise((r) => setTimeout(r, ms));
      active--;
    };
    const first = Array.from({ length: 6 }, (_, k) => gate.run(job(k % 3)));
    await first[0];
    // More callers arrive while slots are freeing and waiters are waking.
    const later = Array.from({ length: 6 }, (_, k) => gate.run(job(k % 2)));
    await Promise.all([...first, ...later]);
    expect(most).toBe(2);
    expect(gate.load).toEqual({ running: 0, queued: 0 });
  });

  it("turns new requests away once too many are waiting", async () => {
    const gate = new Gate({ concurrent: 1, gapMs: 0, perHour: 10_000 }, Date.now);
    const hold = deferred<void>();
    const running = gate.run(() => hold.promise);
    const queued = Array.from({ length: MAX_QUEUED }, () => gate.run(async () => undefined));
    await expect(gate.run(async () => undefined)).rejects.toBeInstanceOf(WebError);
    expect(gate.load.queued).toBe(MAX_QUEUED);
    hold.resolve();
    await Promise.all([running, ...queued]);
    expect(gate.load).toEqual({ running: 0, queued: 0 });
  });

  it("keeps its hourly budget", async () => {
    let t = 0;
    const gate = new Gate({ concurrent: 4, gapMs: 0, perHour: 2 }, () => t);
    await gate.run(async () => undefined);
    await gate.run(async () => undefined);
    await expect(gate.run(async () => undefined)).rejects.toThrow(/hourly/);
    t = 3_600_001;
    await expect(gate.run(async () => 1)).resolves.toBe(1);
  });
});

describe("web source", () => {
  it("reports a body that fails mid-stream as a web error, not a crash", async () => {
    const db = new Database(":memory:");
    for (const s of WEB_MIGRATIONS) db.exec(s);
    const broken = new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array([1, 2, 3]));
        c.error(new Error("socket hang up"));
      },
    });
    const fetchImpl = (async () => new Response(broken, { status: 200, headers: { "content-type": "image/png" } })) as typeof fetch;
    const web = createWebSource({ db, enabled: () => true, fetch: fetchImpl });
    expect(await web.tile(1, 0, 0)).toMatchObject({ ok: false, error: expect.stringContaining("stopped mid-answer") });
  });

  it("names itself as Iris 1", () => {
    expect(USER_AGENT).toMatch(/^Iris\/1 /);
  });
});

describe("server caches", () => {
  it("drops the entry used longest ago, counting reads as use", () => {
    const lru = new Lru<string, number>(2);
    lru.set("a", 1).set("b", 2);
    lru.get("a");
    lru.set("c", 3);
    expect([...lru.keys()]).toEqual(["a", "c"]);
  });

  it("shares an answer in flight and never keeps a refused one", async () => {
    const cache = new TtlCache<{ ok: boolean }>(10);
    let runs = 0;
    const run = async () => (runs++, { ok: runs > 1 });
    await Promise.all([cache.get("k", 1000, run, (v) => v.ok), cache.get("k", 1000, run, (v) => v.ok)]);
    expect(runs).toBe(1);
    expect(await cache.get("k", 1000, run, (v) => v.ok)).toEqual({ ok: true });
    expect(await cache.get("k", 1000, run, (v) => v.ok)).toEqual({ ok: true });
    expect(runs).toBe(2);
    // A ttl of 0 is never stored.
    await cache.get("z", 0, run);
    expect(cache.size).toBe(1);
  });

  it("keeps sharing an answer that takes longer than its time to live", async () => {
    let t = 0;
    const cache = new TtlCache<number>(10, () => t);
    const slow = deferred<number>();
    let runs = 0;
    const run = () => (runs++, slow.promise);
    const first = cache.get("k", 2000, run);
    t = 10_000;
    const second = cache.get("k", 2000, run);
    expect(second).toBe(first);
    slow.resolve(1);
    await first;
    t = 11_000;
    await cache.get("k", 2000, run);
    expect(runs).toBe(1);
    t = 13_001;
    await cache.get("k", 2000, async () => (runs++, 2));
    expect(runs).toBe(2);
  });

  it("runs one job per key at a time and forgets idle keys", async () => {
    const q = new KeyedQueue();
    const order: string[] = [];
    const slow = deferred<void>();
    const a = q.run("t", async () => (await slow.promise, order.push("a")));
    const b = q.run("t", async () => order.push("b"));
    slow.resolve();
    await Promise.all([a, b]);
    expect(order).toEqual(["a", "b"]);
    await new Promise((r) => setTimeout(r, 0));
    expect(q.size).toBe(0);
  });
});
