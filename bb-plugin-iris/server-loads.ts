// Bounded concurrent file reads, local-host detection, and trailing-window log tailing for Iris server.

import { constants as fsConstants } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { tailText } from "./core/live";
import type { LoadResult } from "./core/program";

export const FILE_LOAD_CONCURRENCY = 4;
export const FILE_LOAD_TIMEOUT_MS = 5_000;
/** Trailing bytes read from disk or via Range for tail mode, avoiding 64 MB whole-file reads. */
export const TAIL_WINDOW_BYTES = 512 * 1024;

function inside(root: string, target: string): boolean {
  const rel = path.relative(path.resolve(root), target);
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function errorCode(cause: unknown): unknown {
  return typeof cause === "object" && cause !== null && "code" in cause ? (cause as { code: unknown }).code : null;
}

function fsErrorResult(cause: unknown): LoadResult {
  if (errorCode(cause) === "ENOENT") return { ok: false, error: "file not found" };
  return { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
}

/**
 * Lazily resolves whether a hostId is the local machine by reading bb.sdk.system.config().primaryHostId.
 * Never caches transient errors or null results so the next call retries cleanly.
 */
export function createLocalHostDetector(getConfig: () => Promise<{ primaryHostId?: string | null }>): (hostId: string) => Promise<boolean> {
  let cached: string | null = null;
  let pending: Promise<string | null> | null = null;
  return async function isLocalHost(hostId: string): Promise<boolean> {
    if (hostId === "local") return true;
    if (cached !== null) return hostId === cached;
    if (!pending) {
      pending = getConfig()
        .then((cfg) => {
          const id = typeof cfg?.primaryHostId === "string" && cfg.primaryHostId.length > 0 ? cfg.primaryHostId : null;
          if (id !== null) cached = id;
          return id;
        })
        .catch(() => null)
        .finally(() => {
          pending = null;
        });
    }
    const primary = await pending;
    return primary !== null && hostId === primary;
  };
}

/** Turns a trailing slice of bytes into a tail LoadResult, rejecting binary data and aligning UTF-8 / line boundaries. */
export function parseTailBuffer(slice: Buffer, totalSize: number, offset: number, tailChars: number): LoadResult {
  if (slice.includes(0)) return { ok: false, error: "not a text file" };
  let start = 0;
  if (offset > 0) {
    // Drop up to 3 leading UTF-8 continuation bytes so decoding never begins mid-codepoint.
    while (start < slice.length && start < 3 && (slice[start] & 0xc0) === 0x80) start++;
  }
  const raw = slice.subarray(start).toString("utf8");
  if (offset === 0) {
    const { text, truncated } = tailText(raw, tailChars);
    return { ok: true, value: { text, size: totalSize, truncated } };
  }
  if (raw.length > tailChars) {
    const { text } = tailText(raw, tailChars);
    return { ok: true, value: { text, size: totalSize, truncated: true } };
  }
  const nl = raw.indexOf("\n");
  const text = nl >= 0 && nl < raw.length - 1 ? raw.slice(nl + 1) : raw;
  return { ok: true, value: { text, size: totalSize, truncated: true } };
}

/**
 * Reads only the trailing window of a local file, enforcing symlink containment inside rootPath,
 * non-blocking open (so FIFOs never hang a libuv worker), and the maxFileBytes cap without
 * slurping multi-megabyte logs into memory.
 * Returns null when rootPath does not exist locally (caller should fall back to SDK/remote read).
 */
export async function readTailLocal(
  rootPath: string,
  targetPath: string,
  maxFileBytes: number,
  tailChars: number,
  tailWindowBytes = TAIL_WINDOW_BYTES,
  signal?: AbortSignal,
): Promise<(LoadResult & { final?: true }) | null> {
  if (signal?.aborted) return { ok: false, error: "file read aborted" };
  let realRoot: string;
  try {
    realRoot = await realpath(rootPath);
  } catch {
    return null;
  }
  let realTarget: string;
  try {
    realTarget = await realpath(targetPath);
  } catch (cause) {
    return fsErrorResult(cause);
  }
  if (!inside(realRoot, realTarget)) {
    return { ok: false, error: `${path.basename(targetPath)} is outside this thread's workspace and bb's thread storage` };
  }
  if (signal?.aborted) return { ok: false, error: "file read aborted" };

  // Stat before open so FIFOs, sockets, and directories fail immediately without touching open().
  try {
    const preStat = await stat(realTarget);
    if (!preStat.isFile()) return { ok: false, error: "the file could not be read" };
  } catch (cause) {
    return fsErrorResult(cause);
  }
  if (signal?.aborted) return { ok: false, error: "file read aborted" };

  // O_NONBLOCK protects against a TOCTOU swap to a FIFO between stat() and open().
  let fh;
  try {
    fh = await open(realTarget, fsConstants.O_RDONLY | fsConstants.O_NONBLOCK);
  } catch (cause) {
    return fsErrorResult(cause);
  }
  try {
    const st = await fh.stat();
    if (!st.isFile()) return { ok: false, error: "the file could not be read" };
    if (st.size > maxFileBytes) {
      return { ok: false, error: `the file is ${Math.round(st.size / 1024)} KB, over the ${Math.round(maxFileBytes / 1024)} KB limit`, final: true };
    }
    if (st.size === 0) return { ok: true, value: { text: "", size: 0, truncated: false } };
    if (signal?.aborted) return { ok: false, error: "file read aborted" };
    const readLen = Math.min(st.size, tailWindowBytes);
    const offset = st.size - readLen;
    const buf = Buffer.allocUnsafe(readLen);
    let filled = 0;
    while (filled < readLen) {
      if (signal?.aborted) return { ok: false, error: "file read aborted" };
      const { bytesRead } = await fh.read(buf, filled, readLen - filled, offset + filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    return parseTailBuffer(buf.subarray(0, filled), st.size, offset, tailChars);
  } catch (cause) {
    return fsErrorResult(cause);
  } finally {
    await fh.close().catch(() => undefined);
  }
}

/**
 * Reads only the trailing window over an HTTP preview lease using a suffix Range request.
 * Returns null when the endpoint does not support valid suffix ranges (caller may fall back,
 * unless signal is aborted). Always cancels unused response bodies.
 */
export async function readTailRange(
  url: string,
  maxFileBytes: number,
  tailChars: number,
  tailWindowBytes = TAIL_WINDOW_BYTES,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<(LoadResult & { final?: true }) | null> {
  if (signal?.aborted) return { ok: false, error: "file read aborted" };
  let res: Response;
  try {
    res = await fetchImpl(url, { headers: { range: `bytes=-${tailWindowBytes}` }, signal });
  } catch {
    if (signal?.aborted) return { ok: false, error: "file read aborted" };
    return null;
  }
  const cancelBody = () => res.body?.cancel().catch(() => undefined);
  try {
    if (res.status === 404) {
      await cancelBody();
      return { ok: false, error: "file not found" };
    }
    if (res.status === 416) {
      const range = (res.headers.get("content-range") ?? "").trim();
      await cancelBody();
      if (/^bytes \*\/0$/i.test(range)) return { ok: true, value: { text: "", size: 0, truncated: false } };
      return null;
    }
    if (res.status === 206) {
      const m = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec((res.headers.get("content-range") ?? "").trim());
      if (!m) {
        await cancelBody();
        return null;
      }
      const start = Number(m[1]);
      const end = Number(m[2]);
      const total = Number(m[3]);
      if (total > maxFileBytes) {
        await cancelBody();
        return { ok: false, error: `the file is ${Math.round(total / 1024)} KB, over the ${Math.round(maxFileBytes / 1024)} KB limit`, final: true };
      }
      // Require a valid suffix slice ending at EOF and fitting inside tailWindowBytes.
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || !Number.isSafeInteger(total) || end !== total - 1 || start > end || end - start + 1 > tailWindowBytes) {
        await cancelBody();
        return null;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength > tailWindowBytes) return null;
      return parseTailBuffer(buf, total, start, tailChars);
    }
    if (res.status === 200) {
      const declared = Number(res.headers.get("content-length") ?? "NaN");
      if (Number.isFinite(declared) && declared > maxFileBytes) {
        await cancelBody();
        return { ok: false, error: `the file is ${Math.round(declared / 1024)} KB, over the ${Math.round(maxFileBytes / 1024)} KB limit`, final: true };
      }
      if (Number.isFinite(declared) && declared >= 0 && declared <= tailWindowBytes) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength > tailWindowBytes) return null;
        return parseTailBuffer(buf, buf.byteLength, 0, tailChars);
      }
      await cancelBody();
      return null;
    }
    await cancelBody();
    return null;
  } catch {
    await cancelBody();
    if (signal?.aborted) return { ok: false, error: "file read aborted" };
    return null;
  }
}

/** Runs async work over items with at most `limit` concurrent invocations. */
export async function mapWithConcurrency<T>(items: readonly T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  if (!items.length) return;
  const width = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;
  await Promise.all(
    Array.from({ length: width }, async () => {
      while (cursor < items.length) {
        const index = cursor++;
        await worker(items[index]);
      }
    }),
  );
}

/** Runs a task with a bounded timeout, aborting its AbortSignal when the deadline expires. */
export async function withTimeoutAbort<T>(timeoutMs: number, run: (signal: AbortSignal) => Promise<T>): Promise<{ timedOut: false; value: T } | { timedOut: true }> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  let work: Promise<{ timedOut: false; value: T } | { timedOut: true }> | undefined;
  try {
    const deadline = new Promise<{ timedOut: true }>((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        abort.abort();
        resolve({ timedOut: true });
      }, timeoutMs);
    });
    work = run(abort.signal).then(
      (value): { timedOut: false; value: T } | { timedOut: true } => (timedOut ? { timedOut: true } : { timedOut: false, value }),
      (cause): { timedOut: true } => {
        if (timedOut || abort.signal.aborted) return { timedOut: true };
        throw cause;
      },
    );
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
    // Swallow any late settlement if the deadline won the race.
    work?.catch(() => undefined);
  }
}

export interface FileLoadTask {
  key: string;
  path: string;
  raw: boolean;
  tail: boolean;
}

export async function runBoundedFileLoads(
  tasks: readonly FileLoadTask[],
  load: (task: FileLoadTask, signal: AbortSignal) => Promise<LoadResult>,
  preloaded: Map<string, LoadResult>,
  live: string[],
  opts: { concurrency?: number; timeoutMs?: number } = {},
): Promise<void> {
  const concurrency = opts.concurrency ?? FILE_LOAD_CONCURRENCY;
  const timeoutMs = opts.timeoutMs ?? FILE_LOAD_TIMEOUT_MS;
  await mapWithConcurrency(tasks, concurrency, async (task) => {
    try {
      const outcome = await withTimeoutAbort(timeoutMs, (signal) => load(task, signal));
      if (outcome.timedOut) live.push(task.path);
      else preloaded.set(task.key, outcome.value);
    } catch (cause) {
      preloaded.set(task.key, { ok: false, error: cause instanceof Error ? cause.message : String(cause) });
    }
  });
}
