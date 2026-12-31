// Checking a card the way the person will meet it: its load() calls read here as the card would
// read them (files, bb data, other plugins' feeds), then one check with those answers. iris_check,
// `bb iris check`, pins and iris_card_set all come through here.
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { check, formatReport, loadKey, loadRequests, type CheckReport } from "../core/check";
import { isBbSource } from "../core/bb-data";
import { isPluginSource, loadPluginData, parsePluginSource } from "../core/plugin-data";
import type { LoadResult } from "../core/program";
import { readFileSync } from "node:fs";
import { isReactApp } from "../core/react-kit-meta";
import { FILE_LOAD_CONCURRENCY, runBoundedFileLoads, type FileLoadTask } from "../server-loads";
import { chunkDir } from "./chunks";
import type { Files } from "./files";

export { isReactApp };

/** How long a bb read or a plugin feed may take before the check names it instead of waiting. */
export const SOURCE_TIMEOUT_MS = 5000;

export interface CheckOutcome {
  /** No errors: the card renders as checked. */
  ok: boolean;
  /** The report the agent reads. */
  text: string;
}

/** A load() that never answers: the card's own markup is checked, never the files it reads. */
export const pendingLoad = () => new Promise<LoadResult>(() => undefined);

type Compiler = { compileApp(s: string): { ok: true; code: string } | { ok: false; problems: { message: string; line?: number }[] } };

export function createChecks(deps: {
  bb: BbPluginApi;
  files: Files;
  bbData: { read(threadId: string | null, spec: string): Promise<LoadResult> };
  fetch?: typeof fetch;
  dir?: string;
  fileTimeoutMs?: number;
  fileConcurrency?: number;
}) {
  const { bb, files, bbData } = deps;
  const doFetch = deps.fetch ?? fetch;
  const fileTimeoutMs = deps.fileTimeoutMs ?? SOURCE_TIMEOUT_MS;
  const fileConcurrency = deps.fileConcurrency ?? FILE_LOAD_CONCURRENCY;
  let compiler: Promise<Compiler | null> | null = null;

  /** The iris-react compiler chunk, loaded once: the manifest is read and the module imported on first use. */
  function reactCompiler(): Promise<Compiler | null> {
    compiler ??= (async () => {
      const dir = deps.dir ?? chunkDir();
      if (!dir) return null;
      const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as { entries?: Record<string, string> };
      const file = manifest.entries?.["react-app"];
      if (!file) return null;
      return (await import(pathToFileURL(path.join(dir, file)).href)) as Compiler;
    })();
    compiler.catch(() => (compiler = null));
    return compiler;
  }

  /** iris-react apps compile with the same chunk the frontend loads; nothing is run. */
  async function checkReact(source: string): Promise<CheckOutcome> {
    const chunk = await reactCompiler().catch(() => null);
    if (!chunk) return { ok: false, text: "Error: the iris-react compiler is missing (dist/lazy)" };
    const result = chunk.compileApp(source);
    if (result.ok) {
      const used = [...new Set([...result.code.matchAll(/\b_iris\.([A-Za-z]\w*)/g)].map((m) => m[1]))];
      return { ok: true, text: `OK: the iris-react app compiles.${used.length ? ` From "iris": ${used.join(", ")}.` : ""} Runtime errors show under the app with their line.` };
    }
    return { ok: false, text: result.problems.map((p) => `Error${p.line ? ` (line ${p.line})` : ""}: ${p.message}`).join("\n") };
  }

  /** bb's base URL for plugin feeds, or null where it isn't available. */
  function loopback(): string | null {
    try {
      return bb.server.loopbackBaseUrl || null;
    } catch {
      return null;
    }
  }

  /** A promise's answer, or `fallback` after SOURCE_TIMEOUT_MS, with abort called on timeout. */
  function within<T>(work: Promise<T>, fallback: T, abort?: () => void): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<T>((resolve) => {
      timer = setTimeout(() => {
        abort?.();
        resolve(fallback);
      }, SOURCE_TIMEOUT_MS);
    });
    return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
  }

  /**
   * The sources a card asks for, read here as the card reads them: bb data, plugin feeds, and
   * bounded-concurrency file loads (at most SOURCE_TIMEOUT_MS each). A file or feed that doesn't
   * answer in time is aborted and named in `live`.
   */
  async function readLoads(asked: Iterable<string>, threadId: string | null): Promise<{ preloaded: Map<string, LoadResult>; live: string[] }> {
    const preloaded = new Map<string, LoadResult>();
    const live: string[] = [];
    const reads: Promise<void>[] = [];
    const fileTasks: FileLoadTask[] = [];
    for (const key of new Set(asked)) {
      const raw = key.startsWith("raw:");
      const tail = key.startsWith("tail:");
      const p = raw ? key.slice(4) : tail ? key.slice(5) : key;
      if (isBbSource(p)) {
        reads.push(within(bbData.read(threadId, p), { ok: false, error: "bb didn't answer within 5 s; not checked" }).then((r) => void preloaded.set(key, r)));
        continue;
      }
      if (isPluginSource(p)) {
        const parsed = parsePluginSource(p);
        if (!parsed.ok) {
          preloaded.set(key, parsed);
          continue;
        }
        const base = loopback();
        if (!base) {
          live.push(p);
          continue;
        }
        const abort = new AbortController();
        const feedFetch: typeof fetch = (input, init) => doFetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, abort.signal]) : abort.signal });
        reads.push(
          within<LoadResult | null>(loadPluginData(p, threadId, raw || tail, feedFetch, base), null, () => abort.abort()).then((r) => {
            if (r === null) live.push(p);
            else if (tail && r.ok) preloaded.set(key, { ok: true, value: { text: String(r.value), size: String(r.value).length, truncated: false } });
            else preloaded.set(key, r);
          }),
        );
        continue;
      }
      if (!threadId) {
        preloaded.set(key, { ok: false, error: "no thread to read files from" });
        continue;
      }
      fileTasks.push({ key, path: p, raw, tail });
    }
    if (fileTasks.length && threadId) {
      reads.push(
        runBoundedFileLoads(
          fileTasks,
          (task, signal) => files.loadFile(threadId, task.path, task.raw, task.tail, signal),
          preloaded,
          live,
          { concurrency: fileConcurrency, timeoutMs: fileTimeoutMs },
        ),
      );
    }
    await Promise.all(reads);
    return { preloaded, live };
  }

  /**
   * The card checked on its own, with every load() pending: what blocks a pin or a set, since a
   * file it reads may not exist yet. It also names the sources the card asks for.
   */
  function gate(source: string, saved?: Record<string, unknown>): { report: CheckReport; asked: string[] } {
    const asked = new Set<string>();
    const report = check(source, { saved, load: (p, raw, tail) => (asked.add(loadKey(p, raw, tail)), pendingLoad()) });
    return { report, asked: [...asked] };
  }

  /** The full check: sources read for real, then one check with their answers. */
  async function checkSource(source: string, threadId: string | null, saved?: Record<string, unknown>, asked?: string[]): Promise<CheckOutcome> {
    if (isReactApp(source)) return checkReact(source);
    const { preloaded, live } = await readLoads(asked ?? loadRequests(source, { saved }), threadId);
    const report = check(source, { preloaded, saved, load: pendingLoad });
    const text = formatReport(report);
    return { ok: report.ok, text: live.length ? `${text}\n\nDidn't answer within 5 s, so not checked here (the card reads them live): ${[...new Set(live)].join(", ")}` : text };
  }

  return { checkSource, checkReact, readLoads, gate, isReactApp };
}

export type Checks = ReturnType<typeof createChecks>;
