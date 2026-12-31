// The file reads behind load(), Snippet, players and FileTree. A card reads only its own thread's
// workspace, its thread storage, or the thread storage of another thread in the same project (a
// parent showing its subthreads' screenshots). On this machine every path is resolved through
// its symlinks before it is let through, so a link inside a root can't lead outside it.
import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { parseDataFile } from "../core/data";
import { tailText } from "../core/live";
import type { LoadAnswer, LoadResult } from "../core/program";
import type { FileUrlResult, FolderFilesResult } from "../shared/rpc";
import { TAIL_WINDOW_BYTES, createLocalHostDetector, readTailLocal, readTailRange } from "../server-loads";
import { Lru, TtlCache } from "./cache";

export const MAX_DATA_BYTES = 8 * 1024 * 1024;
/** A live log can grow past the data limit; only its last TAIL_CHARS reach the card. */
export const MAX_TAIL_FILE_BYTES = 64 * 1024 * 1024;
export const TAIL_CHARS = 256 * 1024;
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
export const MAX_MODEL_BYTES = 16 * 1024 * 1024;
export const MAX_MEDIA_DATA_BYTES = 32 * 1024 * 1024;
export const MAX_LIST_FILES = 2000;
export const STORAGE_PREFIX = "$BB_THREAD_STORAGE/";
export const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", avif: "image/avif" };
const LEASE_TTL_MS = 60 * 60_000;
const LEASE_RENEW_MS = 10 * 60_000;
const ROOTS_TTL_MS = 60_000;
/** Dependency and build output folders FileTree and AssetGallery skip. */
export const SKIPPED_FOLDERS = ["node_modules", ".pnpm-store", "bower_components", "Pods", "Carthage", "DerivedData", ".build", ".dd", ".swiftpm", "target", "build", ".next", ".nuxt", ".svelte-kit", ".turbo", ".parcel-cache", ".cache", "coverage", ".venv", "venv", "__pycache__", ".gradle", ".dart_tool"];
const MEDIA_TYPES: Record<string, string> = {
  ...IMAGE_TYPES,
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", ogv: "video/ogg",
  mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", flac: "audio/flac",
  pdf: "application/pdf", ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2", ttc: "font/collection",
};
const THREAD_ID = /^thr_[a-z0-9]+$/;

export interface Root {
  path: string;
  hostId: string;
}

export interface ThreadRoots {
  workspace: Root | null;
  storage: Root | null;
  environmentId: string | null;
  projectId: string | null;
}

export type Resolved = { ok: true; root: Root; target: string; storage: boolean; own: boolean } | { ok: false; error: string };
export type ReadResult = { ok: true; content: string; encoding: "utf8" | "base64"; sha256?: string; modifiedAt?: number } | { ok: false; error: string; final?: true };

/** Whether target is root or below it, compared as written. */
export const inside = (root: string, target: string): boolean => {
  const rel = path.relative(path.resolve(root), path.resolve(target));
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

/**
 * A path with its symlinks resolved (macOS's /var is /private/var): the deepest part that exists
 * is resolved and the rest appended, so a file that doesn't exist yet still compares correctly.
 */
export function real(p: string): string {
  let head = path.resolve(p);
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(realpathSync(head), ...rest);
    } catch {
      const up = path.dirname(head);
      if (up === head) return path.resolve(p);
      rest.unshift(path.basename(head));
      head = up;
    }
  }
}

/**
 * The target written under the root's own form of its path, when it is inside the root once both
 * are resolved through their symlinks; null when it leads outside. A root that doesn't exist on
 * this machine (another host's) is compared as written: bb checks those reads against the root.
 */
export function underRoot(root: string, target: string): string | null {
  if (!existsSync(root)) return inside(root, target) ? path.resolve(target) : null;
  const r = real(root);
  const t = real(target);
  if (!inside(r, t)) return null;
  // Written as asked when it is already under the root; otherwise under the root's own spelling.
  return inside(root, target) ? path.resolve(target) : path.join(root, path.relative(r, t));
}

const errorMessage = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
const statusOf = (cause: unknown) => (typeof cause === "object" && cause !== null && "status" in cause ? (cause as { status: unknown }).status : null);

export function createFiles(bb: BbPluginApi) {
  const roots = new TtlCache<ThreadRoots>(2000);
  /** Whether another thread may be read from: same project, not deleted. Cached a minute. */
  const peers = new TtlCache<string | null>(2000);
  const leases = new Lru<string, { at: number; lease: Promise<{ baseUrl: string; expiresAtMs: number }> }>(500);

  /** fresh: asked from bb now, for a caller that acts on the answer. */
  function threadRoots(threadId: string, fresh = false): Promise<ThreadRoots> {
    if (fresh) roots.delete(threadId);
    return roots.get(threadId, ROOTS_TTL_MS, async () => {
      const [thread, storage] = await Promise.all([bb.sdk.threads.get({ threadId, include: "environment" }), bb.sdk.threads.storageLocation({ threadId }).catch(() => null)]);
      const env = "environment" in thread ? (thread.environment as { id?: string; path?: string; hostId?: string } | null) : null;
      return {
        workspace: env && typeof env.path === "string" && typeof env.hostId === "string" ? { path: env.path, hostId: env.hostId } : null,
        storage: storage ? { path: storage.storageRootPath, hostId: storage.hostId } : null,
        environmentId: env && typeof env.id === "string" ? env.id : null,
        projectId: typeof thread.projectId === "string" ? thread.projectId : null,
      };
    });
  }

  /** The project of another thread, or null when bb has no such thread (or it was deleted). */
  function projectOf(threadId: string): Promise<string | null> {
    return peers.get(threadId, ROOTS_TTL_MS, async () => {
      try {
        const t = await bb.sdk.threads.get({ threadId });
        return t.deletedAt === null && typeof t.projectId === "string" ? t.projectId : null;
      } catch {
        return null;
      }
    });
  }

  /** Where a requested path lands: only inside the thread's workspace, its thread storage, or a same-project thread's storage. */
  async function resolvePath(threadId: string, requested: string): Promise<Resolved> {
    let r: ThreadRoots;
    try {
      r = await threadRoots(threadId);
    } catch (cause) {
      return { ok: false, error: errorMessage(cause) };
    }
    const outside = { ok: false as const, error: `${path.basename(requested)} is outside this thread's workspace and bb's thread storage` };
    let target: string | null = null;
    let root: Root | null = null;
    if (requested.startsWith("$BB_THREAD_STORAGE")) {
      root = r.storage;
      if (root) target = path.resolve(root.path, requested.replace(/^\$BB_THREAD_STORAGE\/?/, ""));
    } else if (path.isAbsolute(requested)) {
      const t = path.resolve(requested);
      if (r.storage && underRoot(r.storage.path, t)) root = r.storage;
      else if (r.workspace && underRoot(r.workspace.path, t)) root = r.workspace;
      if (!root && r.storage && path.basename(r.storage.path) === threadId) {
        // Another thread's storage on the same machine: only inside a real thread folder of bb's
        // thread-storage directory, never loose files there, and only a thread of this project.
        const all = path.dirname(r.storage.path);
        const inAll = underRoot(all, t);
        const other = inAll ? path.relative(all, inAll).split(path.sep)[0] : "";
        if (inAll && THREAD_ID.test(other) && other !== threadId) {
          const project = await projectOf(other);
          if (!project || !r.projectId || project !== r.projectId) return { ok: false, error: `${path.basename(requested)} is in another project's thread storage` };
          const peer = path.join(all, other);
          // The folder itself must resolve to its own directory inside bb's storage folder, never a link elsewhere.
          if (existsSync(peer) && real(peer) !== path.join(real(all), other)) return outside;
          root = { path: peer, hostId: r.storage.hostId };
        }
      }
      target = root ? t : null;
    } else {
      root = r.workspace;
      if (root) target = path.resolve(root.path, requested);
    }
    if (!root || !target) return outside;
    // On this machine, a symlink inside the root must not lead outside it; missing/remote roots check as written.
    const within = underRoot(root.path, target);
    if (!within) return outside;
    return { ok: true, root, target: within, storage: root !== r.workspace, own: root === r.storage };
  }

  /** Only the thread's workspace and thread storage (and same-project thread storage) can be read. */
  async function readFile(threadId: string, requested: string, maxBytes: number, signal?: AbortSignal): Promise<ReadResult> {
    if (signal?.aborted) return { ok: false, error: "file read aborted" };
    const where = await resolvePath(threadId, requested);
    if (!where.ok) return where;
    if (signal?.aborted) return { ok: false, error: "file read aborted" };
    const { root, target } = where;
    try {
      const result = await bb.sdk.files.read({ path: target, rootPath: root.path, hostId: root.hostId, ...(signal ? { signal } : {}) });
      if (!("content" in result)) return { ok: false, error: "the file could not be read" };
      if (result.sizeBytes > maxBytes) return { ok: false, error: `the file is ${Math.round(result.sizeBytes / 1024)} KB, over the ${Math.round(maxBytes / 1024)} KB limit`, final: true };
      const modifiedAt = typeof result.modifiedAtMs === "number" && Number.isFinite(result.modifiedAtMs) ? result.modifiedAtMs : undefined;
      return { ok: true, content: result.content, encoding: result.contentEncoding, sha256: typeof result.sha256 === "string" ? result.sha256 : undefined, ...(modifiedAt ? { modifiedAt } : {}) };
    } catch (cause) {
      if (signal?.aborted) return { ok: false, error: "file read aborted" };
      return { ok: false, error: statusOf(cause) === 404 ? "file not found" : errorMessage(cause) };
    }
  }

  const isLocalHost = createLocalHostDetector(() => bb.sdk.system.config());

  /** Reads only the trailing window over a preview lease via HTTP Range (used for remote hosts when supported). */
  async function tryReadTailRange(root: Root, target: string, signal?: AbortSignal): Promise<LoadResult | null> {
    if (signal?.aborted) return { ok: false, error: "file read aborted" };
    let base: string | null = null;
    try {
      base = bb.server.loopbackBaseUrl || null;
    } catch {
      base = null;
    }
    if (!base) return null;
    let lease: { baseUrl: string; expiresAtMs: number };
    try {
      lease = await leaseRoot(root);
    } catch {
      return null;
    }
    if (signal?.aborted) return { ok: false, error: "file read aborted" };
    const url = new URL(`${lease.baseUrl}/${relUrl(root, target)}`, base).href;
    return readTailRange(url, MAX_TAIL_FILE_BYTES, TAIL_CHARS, TAIL_WINDOW_BYTES, signal);
  }

  /**
   * A file for load(): parsed by its extension, raw text, or the end of a growing log. The answer
   * carries the file's hash, so a live card re-reading an unchanged file skips comparing values.
   */
  async function loadFile(threadId: string, requested: string, raw: boolean, tail = false, signal?: AbortSignal): Promise<LoadResult> {
    return (await readForLoad(threadId, requested, raw, tail, signal)) as LoadResult;
  }

  /** loadFile for a card's re-read: only { unchanged } when the content still has the card's fingerprint. */
  async function loadFileSince(threadId: string, requested: string, raw: boolean, tail: boolean, signal: AbortSignal | undefined, since: string | undefined): Promise<LoadAnswer> {
    return unchangedSince(await readForLoad(threadId, requested, raw, tail, signal, since), since);
  }

  async function readForLoad(threadId: string, requested: string, raw: boolean, tail: boolean, signal?: AbortSignal, since?: string): Promise<LoadAnswer> {
    if (tail) {
      if (signal?.aborted) return { ok: false, error: "file read aborted" };
      const where = await resolvePath(threadId, requested);
      if (!where.ok) return where;
      if (signal?.aborted) return { ok: false, error: "file read aborted" };
      if (await isLocalHost(where.root.hostId)) {
        const local = await readTailLocal(where.root.path, where.target, MAX_TAIL_FILE_BYTES, TAIL_CHARS, TAIL_WINDOW_BYTES, signal);
        if (local) return withTailFingerprint(local);
      } else {
        const ranged = await tryReadTailRange(where.root, where.target, signal);
        if (ranged) return withTailFingerprint(ranged);
      }
      if (signal?.aborted) return { ok: false, error: "file read aborted" };
      const file = await readFile(threadId, requested, MAX_TAIL_FILE_BYTES, signal);
      if (!file.ok) return file;
      if (file.encoding !== "utf8") return { ok: false, error: "not a text file" };
      const { text, truncated } = tailText(file.content, TAIL_CHARS);
      return withTailFingerprint({ ok: true, value: { text, size: Buffer.byteLength(file.content), truncated } });
    }
    const file = await readFile(threadId, requested, MAX_DATA_BYTES, signal);
    if (!file.ok) return file;
    if (file.encoding !== "utf8") return { ok: false, error: "not a text file" };
    const fingerprint = file.sha256;
    const fp = fingerprint ? { fingerprint } : {};
    // A raw read says when the file last changed, so a pinned card that follows it shows its age.
    if (raw) return { ok: true, value: file.content.startsWith("\uFEFF") ? file.content.slice(1) : file.content, ...fp, ...(file.modifiedAt ? { modifiedAt: file.modifiedAt } : {}) };
    // Unchanged since the card's copy: no parse, and nothing large goes back over the wire.
    if (fingerprint && fingerprint === since) return { ok: true, unchanged: true, fingerprint };
    const parsed = parseDataFile(requested, file.content);
    return parsed.ok ? { ...parsed, ...fp } : parsed;
  }

  // ---------- streamed files (players, assets, PDFs, fonts) ----------
  // bb serves files through a preview lease (sdk.files.createPreview): an unguessable URL that
  // answers byte ranges, so a video or PDF plays and seeks without being read whole. A lease
  // covers a whole root, never a folder picked from the path: bb checks every request against
  // the lease's root. When bb can't lease, a file up to MAX_MEDIA_DATA_BYTES comes as a data URL.

  function leaseRoot(root: Root) {
    const key = `${root.hostId}\0${root.path}`;
    const hit = leases.get(key);
    if (hit && hit.at + LEASE_TTL_MS - LEASE_RENEW_MS > Date.now()) return hit.lease;
    const lease = bb.sdk.files.createPreview({ hostId: root.hostId, rootPath: root.path, ttlMs: LEASE_TTL_MS }).then((r) => ({ baseUrl: r.baseUrl, expiresAtMs: r.expiresAtMs }));
    const entry = { at: Date.now(), lease };
    leases.set(key, entry);
    lease.catch(() => leases.peek(key) === entry && leases.delete(key));
    return lease;
  }
  /** A path below a root as "/"-joined, encoded URL segments. */
  const relUrl = (root: Root, target: string) => path.relative(root.path, target).split(path.sep).map(encodeURIComponent).join("/");

  async function fileUrl(threadId: string, requested: string): Promise<FileUrlResult> {
    const where = await resolvePath(threadId, requested);
    if (!where.ok) return where;
    if (path.resolve(where.target) === path.resolve(where.root.path)) return { ok: false, error: "needs a file, not a folder" };
    const name = path.basename(where.target);
    try {
      const lease = await leaseRoot(where.root);
      return { ok: true, url: `${lease.baseUrl}/${relUrl(where.root, where.target)}`, via: "stream", expiresAtMs: lease.expiresAtMs, name };
    } catch (cause) {
      bb.log.warn(`file lease failed, reading ${name} whole: ${errorMessage(cause)}`);
    }
    const file = await readFile(threadId, requested, MAX_MEDIA_DATA_BYTES);
    if (!file.ok) return file;
    const ext = /\.([^./\\]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
    const base64 = file.encoding === "base64" ? file.content : Buffer.from(file.content, "utf8").toString("base64");
    return { ok: true, url: `data:${MEDIA_TYPES[ext] ?? "application/octet-stream"};base64,${base64}`, via: "data", expiresAtMs: null, name };
  }

  /**
   * Files under a folder, scoped to it so big workspaces stay fast. bb's scoped listing doesn't read
   * .gitignore, so dependency and build output folders are skipped by name instead. The folder was
   * resolved through its symlinks above: a linked folder that leads outside the root is refused.
   */
  async function folderFiles(threadId: string, requested: string, limit: number): Promise<FolderFilesResult> {
    const where = await resolvePath(threadId, requested || ".");
    if (!where.ok) return where;
    const { root, target, storage, own } = where;
    let listing;
    try {
      listing = await bb.sdk.files.list({ hostId: root.hostId, path: target, limit, includeHidden: false, excludeNames: [...SKIPPED_FOLDERS] });
    } catch (cause) {
      return { ok: false, error: statusOf(cause) === 404 ? "folder not found" : errorMessage(cause) };
    }
    let lease: { baseUrl: string; expiresAtMs: number } | null = null;
    try {
      lease = await leaseRoot(root);
    } catch {
      lease = null;
    }
    const rel = path.relative(root.path, target).split(path.sep).join("/");
    const sub = relUrl(root, target);
    return {
      ok: true,
      files: listing.files.map((f) => f.path),
      truncated: listing.truncated,
      base: lease ? (sub ? `${lease.baseUrl}/${sub}` : lease.baseUrl) : null,
      expiresAtMs: lease?.expiresAtMs ?? null,
      folder: own ? `$BB_THREAD_STORAGE${rel ? `/${rel}` : ""}` : storage ? path.join(root.path, rel) : rel || ".",
      repoPrefix: storage ? null : rel,
    };
  }

  /** An image as a data URL, for Image and Screens. */
  async function loadImage(threadId: string, p: string): Promise<{ ok: true; dataUrl: string } | { ok: false; error: string; final?: true }> {
    const ext = /\.([^./\\]+)$/.exec(p)?.[1]?.toLowerCase();
    if (!ext || !IMAGE_TYPES[ext]) return { ok: false, error: `only ${Object.keys(IMAGE_TYPES).join(", ")} images can be shown`, final: true };
    const file = await readFile(threadId, p, MAX_IMAGE_BYTES);
    if (!file.ok) return file;
    const base64 = file.encoding === "base64" ? file.content : Buffer.from(file.content, "utf8").toString("base64");
    return { ok: true, dataUrl: `data:${IMAGE_TYPES[ext]};base64,${base64}` };
  }

  /** A 3D model as base64, for Scene. */
  async function loadModel(threadId: string, p: string): Promise<{ ok: true; base64: string; ext: "glb" | "gltf" } | { ok: false; error: string }> {
    const ext = /\.([^./\\]+)$/.exec(p)?.[1]?.toLowerCase();
    if (ext !== "glb" && ext !== "gltf") return { ok: false, error: "models must be .glb or .gltf files" };
    const file = await readFile(threadId, p, MAX_MODEL_BYTES);
    if (!file.ok) return file;
    const base64 = file.encoding === "base64" ? file.content : Buffer.from(file.content, "utf8").toString("base64");
    return { ok: true, base64, ext };
  }

  /** A path the shell expanded inside this thread's storage, written back as $BB_THREAD_STORAGE/... (or as given). */
  async function storageRelative(threadId: string, file: string): Promise<string> {
    if (!path.isAbsolute(file)) return file;
    try {
      const storage = (await threadRoots(threadId)).storage?.path;
      const within = storage ? underRoot(storage, file) : null;
      const rel = storage && within ? path.relative(storage, within) : null;
      return rel ? `$BB_THREAD_STORAGE/${rel.split(path.sep).join("/")}` : file;
    } catch {
      return file;
    }
  }

  return { threadRoots, resolvePath, readFile, loadFile, loadFileSince, fileUrl, folderFiles, loadImage, loadModel, storageRelative, leaseRoot };
}

export type Files = ReturnType<typeof createFiles>;

/** A tail read's own fingerprint (the window's text and the file's size), so live logs skip unchanged re-reads too. */
export function withTailFingerprint(r: LoadResult): LoadResult {
  if (!r.ok || r.fingerprint) return r;
  const v = r.value as { text?: unknown; size?: unknown; truncated?: unknown };
  if (typeof v?.text !== "string") return r;
  const fingerprint = createHash("sha256").update(`${String(v.size)}:${String(v.truncated)}:`).update(v.text).digest("hex");
  return { ...r, fingerprint };
}

/** The answer to a re-read: just { unchanged } when the content still has the card's fingerprint. */
export function unchangedSince(r: LoadAnswer, since: string | undefined): LoadAnswer {
  if (!since || !r.ok || "unchanged" in r || r.fingerprint !== since) return r;
  return { ok: true, unchanged: true, fingerprint: since };
}
