// The on-demand frontend chunks in dist/lazy (committed), each on its own exact route. Nothing
// is read at startup but the manifest: a chunk is read the first time a client asks for it, kept
// in a small cache, and compressed then if its .br or .gz file isn't there.
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompress, constants as zlib, gzip } from "node:zlib";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { Lru } from "./cache";

const brotli = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

const TYPES: Record<string, string> = {
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  webp: "image/webp",
  jpg: "image/jpeg",
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  mp4: "video/mp4",
  wasm: "application/wasm",
};
/** Formats that are compressed already: sent as they are. */
const PACKED = new Set(["png", "webp", "jpg", "woff2", "woff", "mp4"]);

export const chunkType = (name: string): string => TYPES[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ""] ?? "application/octet-stream";

/** Where the chunks are: dist/lazy next to the plugin, or dist/chunks or chunks/ in an older layout. */
export function chunkDir(here: string = import.meta.dirname ?? path.dirname(fileURLToPath(import.meta.url))): string | undefined {
  // This file lives in server/: the plugin root is one up.
  const roots = [path.resolve(here, ".."), here];
  for (const root of roots) for (const d of [path.join(root, "dist", "lazy"), path.join(root, "dist", "chunks"), path.join(root, "chunks")]) if (existsSync(path.join(d, "manifest.json"))) return d;
  return undefined;
}

type Encoding = "br" | "gzip" | null;
interface Body {
  bytes: Uint8Array;
  encoding: Encoding;
}

/** A Buffer as a Uint8Array over the same memory, without copying it. */
const view = (b: Buffer): Uint8Array => new Uint8Array(b.buffer, b.byteOffset, b.byteLength);

const exists = async (file: string): Promise<Buffer | null> => readFile(file).catch(() => null);

/**
 * Reads chunks on demand and keeps the most used ones, up to maxBytes in all. A chunk's three forms
 * (identity, br, gzip) are cached separately, so a client that takes br never holds the others.
 */
export function createChunkStore(dir: string, maxBytes = 24 * 1024 * 1024) {
  const cache = new Lru<string, Promise<Body | null>>(400);
  const sizes = new Map<string, number>();
  let total = 0;

  const evict = () => {
    for (const key of cache.keys()) {
      if (total <= maxBytes) break;
      total -= sizes.get(key) ?? 0;
      sizes.delete(key);
      cache.delete(key);
    }
  };

  async function load(name: string, encoding: Encoding): Promise<Body | null> {
    const file = path.join(dir, name);
    const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
    if (!encoding || PACKED.has(ext)) {
      const identity = await exists(file);
      return identity ? { bytes: view(identity), encoding: null } : null;
    }
    const built = await exists(`${file}.${encoding === "br" ? "br" : "gz"}`);
    if (built) return { bytes: view(built), encoding };
    const identity = await exists(file);
    if (!identity) return null;
    const packed = encoding === "br" ? await brotli(identity, { params: { [zlib.BROTLI_PARAM_QUALITY]: 9, [zlib.BROTLI_PARAM_SIZE_HINT]: identity.byteLength } }) : await gzipAsync(identity, { level: 9 });
    return { bytes: view(packed), encoding };
  }

  return {
    get(name: string, encoding: Encoding): Promise<Body | null> {
      const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
      const key = `${PACKED.has(ext) ? "" : (encoding ?? "")}\0${name}`;
      const hit = cache.get(key);
      if (hit) return hit;
      const body = load(name, encoding);
      cache.set(key, body);
      body.then(
        (b) => {
          if (!b || cache.peek(key) !== body) return void (b || cache.delete(key));
          sizes.set(key, b.bytes.byteLength);
          total += b.bytes.byteLength;
          evict();
        },
        () => cache.delete(key),
      );
      return body;
    },
    /** Bytes held now, for tests. */
    get bytes() {
      return total;
    },
  };
}

/** What a client accepts, in order of preference (respecting RFC 9110 q-values). */
export function pickEncoding(acceptEncoding: string): Encoding {
  let br: number | undefined;
  let gzip: number | undefined;
  let star: number | undefined;
  for (const part of acceptEncoding.split(",")) {
    const tokens = part.trim().split(";").map((s) => s.trim());
    const coding = tokens[0]?.toLowerCase();
    if (!coding) continue;
    let q = 1;
    for (let i = 1; i < tokens.length; i++) {
      const m = /^q\s*=\s*(.+)$/i.exec(tokens[i]);
      if (m) {
        const parsed = Number(m[1].trim());
        q = Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : 0;
        break;
      }
    }
    if (coding === "br") br = Math.max(br ?? 0, q);
    else if (coding === "gzip") gzip = Math.max(gzip ?? 0, q);
    else if (coding === "*") star = Math.max(star ?? 0, q);
  }
  const brQ = br ?? star ?? 0;
  const gzipQ = gzip ?? star ?? 0;
  if (brQ <= 0 && gzipQ <= 0) return null;
  return brQ >= gzipQ ? "br" : "gzip";
}

export function serveChunks(bb: BbPluginApi, dir: string | undefined = chunkDir()) {
  if (!dir) {
    bb.log.warn("no dist/lazy/manifest.json: run node scripts/build-chunks.mjs");
  } else {
    // Only the manifest is read now; every chunk waits for its first request.
    const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as { files: Record<string, number> };
    const store = createChunkStore(dir);
    for (const name of Object.keys(manifest.files)) {
      const type = chunkType(name);
      bb.http.route(
        "GET",
        `/c/${name}`,
        async (c) => {
          const body = await store.get(name, pickEncoding(c.req.header("accept-encoding") ?? ""));
          if (!body) return new Response("not found", { status: 404 });
          const headers: Record<string, string> = {
            "content-type": type,
            "content-length": String(body.bytes.byteLength),
            "cache-control": "public, max-age=31536000, immutable",
            vary: "accept-encoding",
            "x-content-type-options": "nosniff",
          };
          if (body.encoding) headers["content-encoding"] = body.encoding;
          return new Response(body.bytes as Uint8Array<ArrayBuffer>, { status: 200, headers });
        },
        { auth: "local" },
      );
    }
  }

  // Iris's own sample of the public plugin data contract: load("plugin:iris/example") in any card.
  bb.http.route(
    "GET",
    "/iris/example",
    () => {
      const now = Date.now();
      const minute = Math.floor(now / 60_000);
      const points = Array.from({ length: 12 }, (_, k) => ({ t: new Date((minute - 11 + k) * 60_000).toISOString(), value: Math.round(50 + 30 * Math.sin((minute - 11 + k) / 3)) }));
      const body = { source: "iris", updated: new Date(now).toISOString(), seconds: new Date(now).getSeconds(), points };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" } });
    },
    { auth: "local" },
  );
}
