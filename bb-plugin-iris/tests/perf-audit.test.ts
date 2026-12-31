import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Pin, PinnedThread } from "../core/pins";
import type { LoadResult } from "../core/program";
import { PinAlertIndex, runPinAlertTick, syncArchivedThread, syncUnarchivedThread, type ThreadLifecycleRow } from "../pin-alert-index";
import {
  createLocalHostDetector,
  parseTailBuffer,
  readTailLocal,
  readTailRange,
  runBoundedFileLoads,
  withTimeoutAbort,
  type FileLoadTask,
} from "../server-loads";
import { createChecks } from "../server/checks";
import { createFiles } from "../server/files";
import { createPins, pinsKey } from "../server/pins";
import { fakeBb } from "./server-fake";

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("bounded concurrent readLoads & trailing-window tail", () => {
  it("runs independent file loads concurrently up to the cap and aborts timed-out files", async () => {
    const tasks: FileLoadTask[] = Array.from({ length: 8 }, (_, i) => ({
      key: `f${i}.json`,
      path: `f${i}.json`,
      raw: false,
      tail: false,
    }));
    let active = 0;
    let peak = 0;
    let abortedCount = 0;
    const preloaded = new Map<string, LoadResult>();
    const live: string[] = [];

    const started = Date.now();
    await runBoundedFileLoads(
      tasks,
      async (task, signal) => {
        active++;
        peak = Math.max(peak, active);
        try {
          if (task.path === "f2.json") {
            return await new Promise<LoadResult>((_, reject) => {
              signal.addEventListener(
                "abort",
                () => {
                  abortedCount++;
                  reject(new DOMException("aborted", "AbortError"));
                },
                { once: true },
              );
            });
          }
          await new Promise((r) => setTimeout(r, 25));
          return { ok: true, value: { file: task.path } };
        } finally {
          active--;
        }
      },
      preloaded,
      live,
      { concurrency: 4, timeoutMs: 80 },
    );
    const elapsed = Date.now() - started;

    expect(peak).toBe(4);
    expect(elapsed).toBeLessThan(350);
    expect(abortedCount).toBe(1);
    expect(live).toEqual(["f2.json"]);
    expect(preloaded.has("f2.json")).toBe(false);
    expect(preloaded.size).toBe(7);
    expect(preloaded.get("f0.json")).toEqual({ ok: true, value: { file: "f0.json" } });
  });

  it("bounds file load concurrency and per-file timeout inside createChecks.readLoads", async () => {
    const fake = fakeBb();
    let active = 0;
    let peak = 0;
    let aborted = 0;
    const files = {
      loadFile: async (_threadId: string, p: string, _raw: boolean, _tail?: boolean, signal?: AbortSignal): Promise<LoadResult> => {
        active++;
        peak = Math.max(peak, active);
        try {
          if (p === "hang.json") {
            return await new Promise<LoadResult>((_, reject) => {
              signal?.addEventListener(
                "abort",
                () => {
                  aborted++;
                  reject(new DOMException("aborted", "AbortError"));
                },
                { once: true },
              );
            });
          }
          await new Promise((r) => setTimeout(r, 20));
          return { ok: true, value: { name: p } };
        } finally {
          active--;
        }
      },
    } as ReturnType<typeof createFiles>;
    const bbData = { read: async () => ({ ok: true as const, value: {} }) };
    const checks = createChecks({ bb: fake.bb, files, bbData, fileTimeoutMs: 80 });

    const asked = ["a.json", "b.json", "hang.json", "c.json", "d.json", "e.json", "f.json", "g.json"];
    const { preloaded, live } = await checks.readLoads(asked, "thr_a");

    expect(peak).toBe(4);
    expect(aborted).toBe(1);
    expect(live).toEqual(["hang.json"]);
    expect(preloaded.size).toBe(7);
    expect(preloaded.get("a.json")).toEqual({ ok: true, value: { name: "a.json" } });
  });

  it("reads only the trailing window of large local files in tail mode, enforces caps and symlink bounds", async () => {
    const root = makeTempDir("iris-tail-");
    const outside = makeTempDir("iris-outside-");
    const logPath = path.join(root, "big.log");
    const lines = Array.from({ length: 5000 }, (_, i) => `line-${String(i).padStart(5, "0")}: ${"x".repeat(40)}\n`).join("");
    writeFileSync(logPath, lines, "utf8");

    const res = await readTailLocal(root, logPath, 64 * 1024 * 1024, 2048, 4096);
    expect(res?.ok).toBe(true);
    if (!res?.ok) return;
    const val = res.value as { text: string; size: number; truncated: boolean };
    expect(val.size).toBe(Buffer.byteLength(lines, "utf8"));
    expect(val.truncated).toBe(true);
    expect(val.text.length).toBeLessThanOrEqual(2048);
    expect(val.text.endsWith(`line-04999: ${"x".repeat(40)}\n`)).toBe(true);
    // Starts cleanly on a line boundary (not mid-line).
    expect(val.text.startsWith("line-")).toBe(true);

    // Over maxFileBytes is rejected immediately from stat.
    const tooBig = await readTailLocal(root, logPath, 1024, 2048, 4096);
    expect(tooBig).toMatchObject({ ok: false, error: expect.stringContaining("over the 1 KB limit") });

    // Binary file rejected.
    const binPath = path.join(root, "bin.dat");
    writeFileSync(binPath, Buffer.from([65, 66, 0, 67]));
    expect(await readTailLocal(root, binPath, 1024, 256, 256)).toEqual({ ok: false, error: "not a text file" });

    // Symlink escaping rootPath rejected.
    const secret = path.join(outside, "secret.log");
    writeFileSync(secret, "do not read\n");
    const link = path.join(root, "escape.log");
    symlinkSync(secret, link);
    expect(await readTailLocal(root, link, 1024, 256, 256)).toMatchObject({ ok: false, error: expect.stringContaining("outside") });

    // Mid-UTF-8 continuation bytes at the window start are skipped cleanly.
    const emojiBuf = Buffer.from("🚀\nsecond line\n", "utf8");
    const sliced = parseTailBuffer(emojiBuf.subarray(2), emojiBuf.length, 2, 100);
    expect(sliced).toEqual({ ok: true, value: { text: "second line\n", size: emojiBuf.length, truncated: true } });
  });

  it("uses the local trailing-window fast path in createFiles.loadFile without calling sdk.files.read", async () => {
    const ws = makeTempDir("iris-local-tail-ws-");
    const logPath = path.join(ws, "app.log");
    const lines = Array.from({ length: 2000 }, (_, i) => `row-${String(i).padStart(4, "0")}: ${"a".repeat(30)}\n`).join("");
    writeFileSync(logPath, lines, "utf8");

    const fake = fakeBb();
    fake.override("system.config", async () => ({ primaryHostId: "host_primary_42" }));
    fake.threads.set("thr_tail", {
      id: "thr_tail",
      projectId: "prj_1",
      environment: { id: "env_1", path: ws, hostId: "host_primary_42" },
    });
    const files = createFiles(fake.bb);

    const res = await files.loadFile("thr_tail", "app.log", false, true);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const val = res.value as { text: string; size: number; truncated: boolean };
    expect(val.size).toBe(Buffer.byteLength(lines, "utf8"));
    expect(val.text.endsWith(`row-1999: ${"a".repeat(30)}\n`)).toBe(true);
    expect(fake.calls.filter((c) => c.method === "files.read")).toEqual([]);
  });

  it("does not fall back to sdk.files.read when a remote tail loadFile is aborted", async () => {
    const fake = fakeBb();
    fake.override("system.config", async () => ({ primaryHostId: "host_local" }));
    fake.threads.set("thr_remote", {
      id: "thr_remote",
      projectId: "prj_1",
      environment: { id: "env_r", path: "/remote/ws", hostId: "host_remote" },
    });
    const abort = new AbortController();
    fake.override("files.createPreview", async () => {
      abort.abort();
      return { baseUrl: "http://127.0.0.1/preview/ws", expiresAtMs: Date.now() + 60_000 };
    });
    (fake.bb as { server: { loopbackBaseUrl: string } }).server.loopbackBaseUrl = "http://127.0.0.1:1234";
    const files = createFiles(fake.bb);

    const res = await files.loadFile("thr_remote", "app.log", false, true, abort.signal);
    expect(res).toEqual({ ok: false, error: "file read aborted" });
    expect(fake.calls.filter((c) => c.method === "files.read")).toEqual([]);
  });

  it("returns structured errors on open/read permission failures and rejects FIFOs without hanging", async () => {
    const root = makeTempDir("iris-tail-err-");
    const locked = path.join(root, "locked.log");
    writeFileSync(locked, "secret\n", "utf8");
    chmodSync(locked, 0o000);
    try {
      // On non-root macOS/Linux, open fails with EACCES; readTailLocal must return { ok: false } instead of throwing.
      const res = await readTailLocal(root, locked, 1024 * 1024, 1024, 1024);
      if (process.getuid?.() !== 0) {
        expect(res).toMatchObject({ ok: false, error: expect.any(String) });
      }
    } finally {
      chmodSync(locked, 0o644);
    }

    // Named pipe (FIFO) with no writer must return an error immediately instead of blocking a libuv worker.
    if (process.platform !== "win32") {
      const fifo = path.join(root, "pipe.log");
      execFileSync("mkfifo", [fifo]);
      const started = Date.now();
      const fifoRes = await readTailLocal(root, fifo, 1024 * 1024, 1024, 1024);
      expect(Date.now() - started).toBeLessThan(1_000);
      expect(fifoRes).toEqual({ ok: false, error: "the file could not be read" });
    }
  });

  it("detects local host using bb.sdk.system.config().primaryHostId and retries after transient config failures", async () => {
    let calls = 0;
    const isLocal = createLocalHostDetector(async () => {
      calls++;
      if (calls === 1) throw new Error("config unavailable");
      return { primaryHostId: "host-1" };
    });

    // Legacy "local" is recognized without calling config.
    expect(await isLocal("local")).toBe(true);
    expect(calls).toBe(0);

    // First failure is not cached.
    expect(await isLocal("host-1")).toBe(false);
    expect(calls).toBe(1);

    // Next call retries, resolves primaryHostId, and caches it.
    expect(await isLocal("host-1")).toBe(true);
    expect(await isLocal("host-2")).toBe(false);
    expect(await isLocal("host-1")).toBe(true);
    expect(calls).toBe(2);
  });

  it("validates 206 suffix ranges, cancels unused bodies, and does not fall through on abort", async () => {
    // Aborted range fetch returns an explicit error (non-null) so loadFile never falls back to 64 MB readFile.
    const abort = new AbortController();
    let fallbackReads = 0;
    const hangingFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      return await new Promise<Response>((_, reject) => {
        const onAbort = () => reject(new DOMException("aborted", "AbortError"));
        if (init?.signal?.aborted) return onAbort();
        init?.signal?.addEventListener("abort", onAbort, { once: true });
      });
    }) as typeof fetch;
    setTimeout(() => abort.abort(), 30);
    const aborted = await readTailRange("http://127.0.0.1/preview/app.log", 64 * 1024 * 1024, 1024, 4096, abort.signal, hangingFetch);
    if (!aborted && !abort.signal.aborted) fallbackReads++;
    expect(aborted).toEqual({ ok: false, error: "file read aborted" });
    expect(fallbackReads).toBe(0);

    // Helper that tracks whether a Response body stream was cancelled.
    const makeStreamRes = (status: number, headers: Record<string, string>) => {
      let cancelled = false;
      const body = new ReadableStream({
        pull(ctrl) {
          ctrl.enqueue(new Uint8Array(64));
        },
        cancel() {
          cancelled = true;
        },
      });
      return { res: new Response(body, { status, headers }), wasCancelled: () => cancelled };
    };

    // Invalid 206 head slice (end !== total - 1) is rejected and body cancelled.
    const headSlice = makeStreamRes(206, { "content-range": "bytes 0-10/5000" });
    expect(await readTailRange("http://127.0.0.1/f", 64 * 1024 * 1024, 1024, 4096, undefined, (async () => headSlice.res) as typeof fetch)).toBeNull();
    expect(headSlice.wasCancelled()).toBe(true);

    // Oversized 206 window (> tailWindowBytes) is rejected and body cancelled.
    const oversized = makeStreamRes(206, { "content-range": "bytes 0-9999/10000" });
    expect(await readTailRange("http://127.0.0.1/f", 64 * 1024 * 1024, 1024, 4096, undefined, (async () => oversized.res) as typeof fetch)).toBeNull();
    expect(oversized.wasCancelled()).toBe(true);

    // Total over maxFileBytes returns a final error and cancels body.
    const tooBig = makeStreamRes(206, { "content-range": "bytes 9000-9999/10000" });
    expect(await readTailRange("http://127.0.0.1/f", 2048, 1024, 4096, undefined, (async () => tooBig.res) as typeof fetch)).toMatchObject({ ok: false, final: true });
    expect(tooBig.wasCancelled()).toBe(true);

    // 200 response over maxFileBytes returns a final error and cancels body.
    const fullTooBig = makeStreamRes(200, { "content-length": "5000" });
    expect(await readTailRange("http://127.0.0.1/f", 2048, 1024, 4096, undefined, (async () => fullTooBig.res) as typeof fetch)).toMatchObject({ ok: false, final: true });
    expect(fullTooBig.wasCancelled()).toBe(true);

    // Unused 404 body is cancelled.
    const missing = makeStreamRes(404, {});
    expect(await readTailRange("http://127.0.0.1/f", 64 * 1024 * 1024, 1024, 4096, undefined, (async () => missing.res) as typeof fetch)).toEqual({ ok: false, error: "file not found" });
    expect(missing.wasCancelled()).toBe(true);

    // Valid suffix 206 succeeds.
    const validTail = "partial\nline-last\n";
    const ok206 = new Response(validTail, {
      status: 206,
      headers: { "content-range": `bytes ${1000 - validTail.length}-999/1000` },
    });
    expect(await readTailRange("http://127.0.0.1/f", 64 * 1024 * 1024, 1024, 4096, undefined, (async () => ok206) as typeof fetch)).toEqual({
      ok: true,
      value: { text: "line-last\n", size: 1000, truncated: true },
    });
  });

  it("clears the timeout timer when withTimeoutAbort callback throws synchronously", async () => {
    vi.useFakeTimers();
    try {
      await expect(
        withTimeoutAbort(60_000, () => {
          throw new Error("sync boom");
        }),
      ).rejects.toThrow("sync boom");
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("indexed pin-alerts", () => {
  const alertPin: Pin = { id: "build", title: "Build", source: "<Card />", by: "agent", at: 1, alert: { when: "x > 0" } };
  const plainPin: Pin = { id: "info", title: "Info", source: "<Card />", by: "person", at: 2 };

  it("seeds once at boot and skips all KV scans and thread checks when no alerting pins exist", async () => {
    const index = new PinAlertIndex();
    let seedCalls = 0;
    let listCalls = 0;
    const checked: string[] = [];

    const deps = {
      index,
      seedAllPins: async (): Promise<PinnedThread[]> => {
        seedCalls++;
        return [{ threadId: "thr_plain", title: "Plain", projectId: null, pins: [plainPin] }];
      },
      listThreads: async (): Promise<ThreadLifecycleRow[]> => {
        listCalls++;
        return [];
      },
      checkThread: async (id: string) => {
        checked.push(id);
      },
    };

    expect(await runPinAlertTick(deps)).toBe(0);
    expect(await runPinAlertTick(deps)).toBe(0);
    expect(await runPinAlertTick(deps)).toBe(0);

    expect(seedCalls).toBe(1);
    expect(listCalls).toBe(0);
    expect(checked).toEqual([]);
  });

  it("checks only active alerting threads and drops them on unpin, archive, or delete", async () => {
    const index = new PinAlertIndex();
    let seedCalls = 0;
    const listedBatches: string[][] = [];
    const checked: string[] = [];
    const threadStates = new Map<string, ThreadLifecycleRow>([
      ["thr_1", { id: "thr_1", title: "Active 1", archivedAt: null, deletedAt: null }],
      ["thr_2", { id: "thr_2", title: "Active 2", archivedAt: null, deletedAt: null }],
    ]);

    const deps = {
      index,
      seedAllPins: async (): Promise<PinnedThread[]> => {
        seedCalls++;
        return [
          { threadId: "thr_1", title: "Active 1", projectId: null, pins: [alertPin] },
          { threadId: "thr_plain", title: "Plain", projectId: null, pins: [plainPin] },
        ];
      },
      listThreads: async (ids: string[]) => {
        listedBatches.push(ids);
        return ids.map((id) => threadStates.get(id)).filter((r): r is ThreadLifecycleRow => Boolean(r));
      },
      checkThread: async (id: string) => {
        checked.push(id);
      },
    };

    // First tick seeds once and checks only thr_1.
    expect(await runPinAlertTick(deps)).toBe(1);
    expect(seedCalls).toBe(1);
    expect(listedBatches).toEqual([["thr_1"]]);
    expect(checked).toEqual(["thr_1"]);

    // Pinning an alert on thr_2 adds it without any KV list scan.
    index.sync("thr_2", [alertPin]);
    expect(await runPinAlertTick(deps)).toBe(2);
    expect(seedCalls).toBe(1);
    expect(listedBatches[1]).toEqual(["thr_1", "thr_2"]);
    expect(checked).toEqual(["thr_1", "thr_1", "thr_2"]);

    // Archiving thr_1 via lifecycle event removes it immediately.
    index.remove("thr_1");
    // Archiving thr_2 externally is also pruned during the tick.
    threadStates.set("thr_2", { id: "thr_2", title: "Active 2", archivedAt: 123, deletedAt: null });
    expect(await runPinAlertTick(deps)).toBe(0);
    expect(index.size).toBe(0);

    // Next tick does zero listThreads calls and zero checkThread calls.
    const beforeLists = listedBatches.length;
    expect(await runPinAlertTick(deps)).toBe(0);
    expect(listedBatches.length).toBe(beforeLists);
  });

  it("does not clobber live unpin/archive mutations that occur before boot seeding completes", () => {
    const index = new PinAlertIndex();
    index.remove("thr_archived");
    index.sync("thr_new", [alertPin]);
    index.seedFrom([
      { threadId: "thr_archived", title: "Old", projectId: null, pins: [alertPin] },
      { threadId: "thr_existing", title: "Existing", projectId: null, pins: [alertPin] },
    ]);
    expect(index.has("thr_archived")).toBe(false);
    expect(index.has("thr_new")).toBe(true);
    expect(index.has("thr_existing")).toBe(true);
  });

  it("retries boot seeding on subsequent ticks when the first seed fails transiently", async () => {
    const index = new PinAlertIndex();
    let seedCalls = 0;
    const seedErrors: unknown[] = [];
    const checked: string[] = [];

    const deps = {
      index,
      seedAllPins: async (): Promise<PinnedThread[]> => {
        seedCalls++;
        if (seedCalls === 1) throw new Error("transient kv outage");
        return [{ threadId: "thr_pre", title: "Pre-existing", projectId: null, pins: [alertPin] }];
      },
      listThreads: async (ids: string[]): Promise<ThreadLifecycleRow[]> => ids.map((id) => ({ id, title: "Pre-existing", archivedAt: null, deletedAt: null })),
      checkThread: async (id: string) => {
        checked.push(id);
      },
      onSeedError: (e: unknown) => seedErrors.push(e),
    };

    // Tick 1 fails seeding: isSeeded() must stay false.
    expect(await runPinAlertTick(deps)).toBe(0);
    expect(seedCalls).toBe(1);
    expect(seedErrors).toHaveLength(1);
    expect(index.isSeeded()).toBe(false);
    expect(checked).toEqual([]);

    // Tick 2 retries seeding, succeeds, marks seeded, and checks pre-existing alert.
    expect(await runPinAlertTick(deps)).toBe(1);
    expect(seedCalls).toBe(2);
    expect(index.isSeeded()).toBe(true);
    expect(checked).toEqual(["thr_pre"]);

    // Tick 3 uses the index with no further seedAllPins call.
    expect(await runPinAlertTick(deps)).toBe(1);
    expect(seedCalls).toBe(2);
    expect(checked).toEqual(["thr_pre", "thr_pre"]);
  });

  it("never resurrects a thread archived or unpinned while listThreads is awaiting", async () => {
    const index = new PinAlertIndex();
    index.seedFrom([{ threadId: "thr_race", title: "Racing", projectId: null, pins: [alertPin] }]);
    const checked: string[] = [];

    expect(
      await runPinAlertTick({
        index,
        seedAllPins: async () => [],
        listThreads: async (ids) => {
          // Thread is archived mid-flight while listThreads is in progress.
          index.remove("thr_race");
          return ids.map((id) => ({ id, title: "Racing", archivedAt: null, deletedAt: null }));
        },
        checkThread: async (id) => {
          checked.push(id);
        },
      }),
    ).toBe(0);

    expect(index.has("thr_race")).toBe(false);
    expect(checked).toEqual([]);
  });

  it("serializes unarchive reads against subsequent archive and invalidates seed on transient KV failure", async () => {
    const index = new PinAlertIndex();
    index.seedFrom([]);
    const locks = new Map<string, Promise<unknown>>();
    const withLock = <T,>(threadId: string, fn: () => Promise<T>): Promise<T> => {
      const prev = locks.get(threadId) ?? Promise.resolve();
      const next = prev.then(fn, fn);
      locks.set(threadId, next.catch(() => undefined));
      return next;
    };

    // Race 1: thread is unarchived, then archived before readPins resolves.
    let resolvePins!: (pins: Pin[]) => void;
    const unarchivePromise = syncUnarchivedThread({
      index,
      threadId: "thr_flip",
      title: "Flipped",
      withLock,
      readPins: () =>
        new Promise<Pin[]>((resolve) => {
          resolvePins = resolve;
        }),
    });
    // Wait a microtask so readPins starts.
    await Promise.resolve();
    const archivePromise = syncArchivedThread({ index, threadId: "thr_flip", withLock });
    resolvePins([alertPin]);
    await Promise.all([unarchivePromise, archivePromise]);
    expect(index.has("thr_flip")).toBe(false);

    // Race 2: archive immediately followed by unarchive must not let archive's queued lock callback cancel unarchive.
    index.sync("thr_reopen", [alertPin]);
    const pArch = syncArchivedThread({ index, threadId: "thr_reopen", withLock });
    const pUnarch = syncUnarchivedThread({
      index,
      threadId: "thr_reopen",
      title: "Reopened",
      withLock,
      readPins: async () => [alertPin],
    });
    await Promise.all([pArch, pUnarch]);
    expect(index.has("thr_reopen")).toBe(true);
    expect(index.titleOf("thr_reopen")).toBe("Reopened");

    // Race 3: archive queued behind an in-flight writePins still clears the thread after writePins finishes.
    let finishWrite!: () => void;
    const inFlightWrite = withLock("thr_inflight", async () => {
      await new Promise<void>((r) => {
        finishWrite = r;
      });
      index.sync("thr_inflight", [alertPin]);
    });
    await Promise.resolve();
    const queuedArchive = syncArchivedThread({ index, threadId: "thr_inflight", withLock });
    finishWrite();
    await Promise.all([inFlightWrite, queuedArchive]);
    expect(index.has("thr_inflight")).toBe(false);

    // Race 4: transient KV error on unarchive marks index unseeded so next tick recovers.
    expect(index.isSeeded()).toBe(true);
    await syncUnarchivedThread({
      index,
      threadId: "thr_kv_err",
      title: "KV Err",
      withLock,
      readPins: async () => {
        throw new Error("kv read failed");
      },
    });
    expect(index.isSeeded()).toBe(false);
  });

  it("prunes archived/deleted threads, restores unarchived threads, and retries strict boot seed in createPins", async () => {
    const fake = fakeBb();
    const ws = makeTempDir("iris-pins-ws-");
    mkdirSync(ws, { recursive: true });
    fake.threads.set("thr_a", { id: "thr_a", projectId: "prj_1", title: "Build thread" });
    fake.kv.set(pinsKey("thr_a"), {
      pins: [{ id: "build", title: "Build", source: '<Card title="Build"><Text>ok</Text></Card>', by: "agent", at: 1, alert: { when: "true" } }],
    });

    // Simulate a transient threads.list outage during the first boot seed.
    let failSeed = true;
    fake.override("threads.list", async (args: { threadIds?: string[] }) => {
      if (failSeed) throw new Error("transient threads outage");
      return (args.threadIds ?? [...fake.threads.keys()])
        .map((id) => fake.threads.get(id))
        .filter((t): t is NonNullable<typeof t> => Boolean(t))
        .map((t) => ({
          id: t.id,
          projectId: t.projectId,
          parentThreadId: null,
          deletedAt: t.deletedAt ?? null,
          archivedAt: t.archivedAt ?? null,
          title: t.title ?? t.id,
          titleFallback: null,
          environmentId: null,
        }));
    });

    const files = createFiles(fake.bb);
    const bbData = { read: async () => ({ ok: true as const, value: { status: "idle" } }) };
    const checks = createChecks({ bb: fake.bb, files, bbData });
    const pins = createPins({ bb: fake.bb, files, checks, now: () => 2000 });

    // Round 1 fails seeding transiently -> does not permanently disable alerts.
    expect(await pins.alertRound()).toBe(0);
    expect(pins.alertingThreads()).toEqual([]);

    // Round 2 retries seeding, finds thr_a, and fires the alert.
    failSeed = false;
    expect(await pins.alertRound()).toBe(1);
    expect(pins.alertingThreads()).toEqual(["thr_a"]);
    expect(fake.published.some((p) => p.channel === "iris-alert")).toBe(true);

    // thread.archived event prunes thr_a immediately so subsequent rounds do zero threads.list calls.
    await fake.emit("thread.archived", { thread: { id: "thr_a", title: "Build thread", titleFallback: null } });
    expect(pins.alertingThreads()).toEqual([]);
    fake.calls.length = 0;
    expect(await pins.alertRound()).toBe(0);
    expect(fake.calls.filter((c) => c.method === "threads.list")).toEqual([]);

    // thread.unarchived restores thr_a cleanly.
    await fake.emit("thread.unarchived", { thread: { id: "thr_a", title: "Build thread", titleFallback: null } });
    expect(pins.alertingThreads()).toEqual(["thr_a"]);

    // thread.deleted prunes thr_a cleanly.
    await fake.emit("thread.deleted", { thread: { id: "thr_a", title: "Build thread", titleFallback: null } });
    expect(pins.alertingThreads()).toEqual([]);
  });
});
