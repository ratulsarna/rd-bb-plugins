import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { brotliCompressSync, brotliDecompressSync, gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chunkDir, chunkType, createChunkStore, pickEncoding, serveChunks } from "../server/chunks";
import { fakeBb } from "./server-fake";

let dir: string;
const js = "export const x = 1;\n".repeat(500);

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "iris-chunks-"));
  writeFileSync(path.join(dir, "a.js"), js);
  writeFileSync(path.join(dir, "b.css"), "body{color:red}\n".repeat(100));
  writeFileSync(path.join(dir, "b.css.br"), brotliCompressSync(Buffer.from("prebuilt")));
  writeFileSync(path.join(dir, "shot.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
  writeFileSync(path.join(dir, "icon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
  writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ files: { "a.js": 1, "b.css": 1, "shot.png": 1, "icon.svg": 1, "late.js": 1 }, entries: {} }));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

type Ctx = { req: { header(name: string): string | undefined } };
const request = (accept: string): Ctx => ({ req: { header: (n) => (n === "accept-encoding" ? accept : undefined) } });

describe("chunk types", () => {
  it("names images and fonts by what they are, so nosniff never blocks them", () => {
    expect(chunkType("a11y-page-x.png")).toBe("image/png");
    expect(chunkType("logo.svg")).toBe("image/svg+xml");
    expect(chunkType("photo.webp")).toBe("image/webp");
    expect(chunkType("app-X.js")).toBe("text/javascript; charset=utf-8");
    expect(chunkType("font.woff2")).toBe("font/woff2");
    expect(pickEncoding("gzip, deflate, br")).toBe("br");
    expect(pickEncoding("gzip")).toBe("gzip");
    expect(pickEncoding("")).toBeNull();
    expect(pickEncoding("br;q=0")).toBeNull();
    expect(pickEncoding("br;q=0, gzip")).toBe("gzip");
    expect(pickEncoding("br;q=0.000, gzip;q=1.0")).toBe("gzip");
    expect(pickEncoding("br;q=0, *")).toBe("gzip");
    expect(pickEncoding("*;q=0")).toBeNull();
    expect(pickEncoding("gzip;q=1, br;q=0.5")).toBe("gzip");
    expect(pickEncoding("gzip;q=0, br;q=0.5")).toBe("br");
    expect(pickEncoding("x-br, notgzip")).toBeNull();
  });
  it("finds the committed dist/lazy from the server folder", () => {
    expect(chunkDir()).toMatch(/dist[/\\]lazy$/);
  });
  it("prefers dist/lazy over dist/chunks when both exist and falls back to dist/chunks", () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "iris-chunkdir-"));
    try {
      const serverDir = path.join(tmp, "server");
      const lazyDir = path.join(tmp, "dist", "lazy");
      const legacyDir = path.join(tmp, "dist", "chunks");
      mkdirSync(serverDir, { recursive: true });
      mkdirSync(legacyDir, { recursive: true });
      writeFileSync(path.join(legacyDir, "manifest.json"), "{}");
      expect(chunkDir(serverDir)).toBe(legacyDir);
      mkdirSync(lazyDir, { recursive: true });
      writeFileSync(path.join(lazyDir, "manifest.json"), "{}");
      expect(chunkDir(serverDir)).toBe(lazyDir);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("chunk store", () => {
  it("compresses on first request when no .br or .gz file is there, then serves it from memory", async () => {
    const store = createChunkStore(dir);
    const br = await store.get("a.js", "br");
    expect(br?.encoding).toBe("br");
    expect(brotliDecompressSync(Buffer.from(br?.bytes ?? [])).toString()).toBe(js);
    const gz = await store.get("a.js", "gzip");
    expect(gunzipSync(Buffer.from(gz?.bytes ?? [])).toString()).toBe(js);
    expect(await store.get("a.js", "br")).toBe(br);
  });
  it("prefers a prebuilt .br file", async () => {
    const store = createChunkStore(dir);
    expect(brotliDecompressSync(Buffer.from((await store.get("b.css", "br"))?.bytes ?? [])).toString()).toBe("prebuilt");
  });
  it("sends images as they are, whatever the client accepts", async () => {
    const store = createChunkStore(dir);
    const png = await store.get("shot.png", "br");
    expect(png?.encoding).toBeNull();
    expect([...(png?.bytes ?? [])]).toEqual([...readFileSync(path.join(dir, "shot.png"))]);
  });
  it("stays under its byte budget", async () => {
    const store = createChunkStore(dir, 2000);
    await store.get("a.js", null);
    await store.get("b.css", null);
    await store.get("icon.svg", null);
    expect(store.bytes).toBeLessThanOrEqual(2000);
  });
});

describe("chunk routes", () => {
  it("reads nothing but the manifest at startup and answers with type and length", async () => {
    const fake = fakeBb();
    serveChunks(fake.bb, dir);
    expect(fake.routes.has("GET /c/late.js")).toBe(true);
    // Written after the routes exist: served because chunks are read on request.
    writeFileSync(path.join(dir, "late.js"), "export const late = true;\n");
    const res = (await fake.routes.get("GET /c/late.js")?.(request(""))) as Response;
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("export const late = true;\n");
    expect(res.headers.get("content-length")).toBe(String("export const late = true;\n".length));

    const png = (await fake.routes.get("GET /c/shot.png")?.(request("br"))) as Response;
    expect(png.headers.get("content-type")).toBe("image/png");
    expect(png.headers.get("content-encoding")).toBeNull();
    expect(png.headers.get("x-content-type-options")).toBe("nosniff");

    const a = (await fake.routes.get("GET /c/a.js")?.(request("br"))) as Response;
    expect(a.headers.get("content-encoding")).toBe("br");
    expect(Number(a.headers.get("content-length"))).toBe((await a.arrayBuffer()).byteLength);
    expect(fake.routes.has("GET /iris/example")).toBe(true);
  });
  it("answers 404 for a listed chunk that is missing", async () => {
    const fake = fakeBb();
    writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ files: { "gone.js": 1 } }));
    serveChunks(fake.bb, dir);
    expect(((await fake.routes.get("GET /c/gone.js")?.(request(""))) as Response).status).toBe(404);
  });
});
