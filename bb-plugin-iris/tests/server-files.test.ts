import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFiles, inside, real, underRoot, unchangedSince, withTailFingerprint } from "../server/files";
import { fakeBb, type FakeThread } from "./server-fake";

// A workspace, bb's thread-storage folder with three threads, and a secret folder outside all of them.
let tmp: string;
let ws: string;
let storageDir: string;
let secret: string;

beforeAll(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "iris-files-"));
  ws = path.join(tmp, "ws");
  storageDir = path.join(tmp, "storage");
  secret = path.join(tmp, "secret");
  for (const d of [ws, path.join(ws, "src"), secret, path.join(storageDir, "thr_a"), path.join(storageDir, "thr_b"), path.join(storageDir, "thr_c")]) mkdirSync(d, { recursive: true });
  writeFileSync(path.join(ws, "src", "a.json"), '{"n": 1}');
  writeFileSync(path.join(secret, "key.txt"), "do not read");
  writeFileSync(path.join(storageDir, "thr_a", "own.json"), '{"own": true}');
  writeFileSync(path.join(storageDir, "thr_b", "shot.json"), '{"sibling": true}');
  writeFileSync(path.join(storageDir, "thr_c", "other.json"), '{"foreign": true}');
  writeFileSync(path.join(storageDir, "loose.json"), "{}");
  symlinkSync(path.join(secret, "key.txt"), path.join(ws, "link.txt"));
  symlinkSync(secret, path.join(ws, "linkdir"));
  symlinkSync(path.join(secret, "key.txt"), path.join(storageDir, "thr_a", "escape.txt"));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function setup() {
  const fake = fakeBb();
  fake.threads.set("thr_a", { id: "thr_a", projectId: "prj_1", environment: { id: "env_1", path: ws, hostId: "host_local" }, storage: path.join(storageDir, "thr_a") });
  fake.threads.set("thr_b", { id: "thr_b", projectId: "prj_1", parentThreadId: "thr_a", storage: path.join(storageDir, "thr_b") });
  fake.threads.set("thr_c", { id: "thr_c", projectId: "prj_2", storage: path.join(storageDir, "thr_c") });
  return { fake, files: createFiles(fake.bb) };
}

describe("path helpers", () => {
  it("compares paths as written and through symlinks", () => {
    expect(inside("/a/b", "/a/b/c")).toBe(true);
    expect(inside("/a/b", "/a/b")).toBe(true);
    expect(inside("/a/b", "/a/bc")).toBe(false);
    expect(inside("/a/b", "/a/b/../c")).toBe(false);
    expect(underRoot(ws, path.join(ws, "link.txt"))).toBeNull();
    expect(underRoot(ws, path.join(ws, "src", "a.json"))).toBe(path.join(ws, "src", "a.json"));
  });
  it("resolves a file that doesn't exist yet through its nearest existing folder", () => {
    expect(real(path.join(ws, "new", "deeper", "x.json"))).toBe(path.join(realpathSync(ws), "new", "deeper", "x.json"));
    expect(underRoot(ws, path.join(ws, "new", "deeper", "x.json"))).toBe(path.join(ws, "new", "deeper", "x.json"));
  });
  it("accepts the root under another spelling of the same folder (/var and /private/var)", () => {
    const realWs = realpathSync(ws);
    if (realWs === ws) return; // only where the temp folder sits behind a symlink, as on macOS
    expect(underRoot(ws, path.join(realWs, "src", "a.json"))).toBe(path.join(ws, "src", "a.json"));
  });
  it("compares a root that isn't on this machine as written", () => {
    expect(underRoot("/no/such/root", "/no/such/root/a.txt")).toBe("/no/such/root/a.txt");
    expect(underRoot("/no/such/root", "/no/such/other.txt")).toBeNull();
  });
});

describe("load() reads", () => {
  it("reads workspace files and thread storage, with the file's hash", async () => {
    const { files } = setup();
    const r = await files.loadFile("thr_a", "src/a.json", false);
    expect(r).toMatchObject({ ok: true, value: { n: 1 } });
    expect(r.ok && r.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(await files.loadFile("thr_a", "$BB_THREAD_STORAGE/own.json", false)).toMatchObject({ ok: true, value: { own: true } });
  });
  it("answers a re-read of an unchanged file with { unchanged } instead of the content", async () => {
    const { files } = setup();
    const first = await files.loadFile("thr_a", "src/a.json", false);
    const fp = first.ok ? first.fingerprint : undefined;
    expect(fp).toBeTruthy();
    expect(await files.loadFileSince("thr_a", "src/a.json", false, false, undefined, fp)).toEqual({ ok: true, unchanged: true, fingerprint: fp });
    expect(await files.loadFileSince("thr_a", "src/a.json", true, false, undefined, fp)).toEqual({ ok: true, unchanged: true, fingerprint: fp });
    // Another fingerprint, or none, brings the content.
    expect(await files.loadFileSince("thr_a", "src/a.json", false, false, undefined, "f".repeat(64))).toMatchObject({ ok: true, value: { n: 1 } });
    expect(await files.loadFileSince("thr_a", "src/a.json", false, false, undefined, undefined)).toMatchObject({ ok: true, value: { n: 1 } });
  });
  it("fingerprints tail reads, so an unchanged log answers { unchanged } too", () => {
    const a = withTailFingerprint({ ok: true, value: { text: "line 1\n", size: 7, truncated: false } });
    const b = withTailFingerprint({ ok: true, value: { text: "line 1\n", size: 7, truncated: false } });
    const grown = withTailFingerprint({ ok: true, value: { text: "line 1\n", size: 9, truncated: false } });
    const fp = a.ok ? a.fingerprint : undefined;
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
    expect(b.ok && b.fingerprint).toBe(fp);
    expect(grown.ok && grown.fingerprint).not.toBe(fp);
    expect(unchangedSince(b, fp)).toEqual({ ok: true, unchanged: true, fingerprint: fp });
    expect(unchangedSince(grown, fp)).toBe(grown);
  });
  it("refuses paths that climb out or point elsewhere", async () => {
    const { files } = setup();
    expect(await files.loadFile("thr_a", "../secret/key.txt", true)).toMatchObject({ ok: false });
    expect(await files.loadFile("thr_a", path.join(secret, "key.txt"), true)).toMatchObject({ ok: false });
    expect(await files.loadFile("thr_a", "$BB_THREAD_STORAGE/../thr_c/other.json", false)).toMatchObject({ ok: false });
  });
  it("refuses a symlink inside the workspace or storage that leads outside", async () => {
    const { files } = setup();
    const viaWorkspace = await files.loadFile("thr_a", "link.txt", true);
    expect(viaWorkspace).toMatchObject({ ok: false });
    expect(JSON.stringify(viaWorkspace)).not.toContain("do not read");
    expect(await files.loadFile("thr_a", "linkdir/key.txt", true)).toMatchObject({ ok: false });
    expect(await files.loadFile("thr_a", "$BB_THREAD_STORAGE/escape.txt", true)).toMatchObject({ ok: false });
    expect(await files.loadFile("thr_a", path.join(ws, "link.txt"), true)).toMatchObject({ ok: false });
  });
  it("reads a same-project thread's storage, never another project's or loose files", async () => {
    const { files } = setup();
    expect(await files.loadFile("thr_a", path.join(storageDir, "thr_b", "shot.json"), false)).toMatchObject({ ok: true, value: { sibling: true } });
    const foreign = await files.loadFile("thr_a", path.join(storageDir, "thr_c", "other.json"), false);
    expect(foreign).toMatchObject({ ok: false, error: expect.stringContaining("another project") });
    expect(await files.loadFile("thr_a", path.join(storageDir, "loose.json"), false)).toMatchObject({ ok: false });
    // A thread bb doesn't know reads as another project's.
    mkdirSync(path.join(storageDir, "thr_zz"), { recursive: true });
    writeFileSync(path.join(storageDir, "thr_zz", "x.json"), "{}");
    expect(await files.loadFile("thr_a", path.join(storageDir, "thr_zz", "x.json"), false)).toMatchObject({ ok: false });
  });
  it("refuses a deleted thread's storage", async () => {
    const { fake, files } = setup();
    fake.threads.set("thr_b", { ...(fake.threads.get("thr_b") as FakeThread), deletedAt: 1 });
    expect(await files.loadFile("thr_a", path.join(storageDir, "thr_b", "shot.json"), false)).toMatchObject({ ok: false });
  });
  it("accepts a file named through the real path of a symlinked workspace (C1)", async () => {
    const wsLink = path.join(tmp, "ws-link");
    symlinkSync(ws, wsLink);
    const fake = fakeBb();
    fake.threads.set("thr_link", { id: "thr_link", projectId: "prj_1", environment: { id: "env_1", path: wsLink, hostId: "host_local" }, storage: path.join(storageDir, "thr_a") });
    const files = createFiles(fake.bb);
    const realFile = path.join(realpathSync(wsLink), "src", "a.json");
    expect(await files.loadFile("thr_link", realFile, false)).toMatchObject({ ok: true, value: { n: 1 } });
  });
  it("refuses a same-project peer storage folder symlinked to another project's storage (X3)", async () => {
    const peerLink = path.join(storageDir, "thr_d");
    symlinkSync(path.join(storageDir, "thr_c"), peerLink);
    const { fake, files } = setup();
    fake.threads.set("thr_d", { id: "thr_d", projectId: "prj_1", storage: peerLink });
    expect(await files.loadFile("thr_a", path.join(peerLink, "other.json"), false)).toMatchObject({ ok: false });
  });
});

describe("folder listings", () => {
  it("lists a folder inside the workspace", async () => {
    const { files } = setup();
    const r = await files.folderFiles("thr_a", "src", 100);
    expect(r).toMatchObject({ ok: true, files: ["a.json"], folder: "src", repoPrefix: "src" });
  });
  it("refuses a linked folder that leads outside the workspace", async () => {
    const { fake, files } = setup();
    const r = await files.folderFiles("thr_a", "linkdir", 100);
    expect(r).toMatchObject({ ok: false });
    expect(fake.calls.some((c) => c.method === "files.list")).toBe(false);
  });
  it("refuses another project's thread storage", async () => {
    const { files } = setup();
    expect(await files.folderFiles("thr_a", path.join(storageDir, "thr_c"), 100)).toMatchObject({ ok: false });
    expect(await files.folderFiles("thr_a", path.join(storageDir, "thr_b"), 100)).toMatchObject({ ok: true, files: ["shot.json"] });
  });
});

describe("thread roots", () => {
  it("asks bb once per thread within a minute, and keeps the cache bounded", async () => {
    const { fake, files } = setup();
    await Promise.all([files.threadRoots("thr_a"), files.threadRoots("thr_a"), files.loadFile("thr_a", "src/a.json", false)]);
    expect(fake.calls.filter((c) => c.method === "threads.get" && (c.args as { threadId: string }).threadId === "thr_a").length).toBe(1);
  });
  it("writes an expanded storage path back as $BB_THREAD_STORAGE", async () => {
    const { files } = setup();
    expect(await files.storageRelative("thr_a", path.join(storageDir, "thr_a", "status.iris"))).toBe("$BB_THREAD_STORAGE/status.iris");
    expect(await files.storageRelative("thr_a", "src/a.json")).toBe("src/a.json");
  });
});
