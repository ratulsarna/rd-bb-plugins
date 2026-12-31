import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_LINKS, MAX_TILES, cleanTarget, compareSource, mediaLinks, mediaTiles, pairKey, pathsInCards, stripLayout } from "../core/media-links";
import { compile } from "../core/program";
import { createFiles } from "../server/files";
import { createStrip } from "../server/strip";
import { answerFresh } from "../ui/media-strip";
import { fakeBb } from "./server-fake";

const paths = (text: string) => mediaLinks(text).map((l) => l.path);

describe("media links in a reply", () => {
  it("finds markdown links and bare paths, in reading order, each once", () => {
    const text = "Done. See [home](shots/home.png), then shots/settings.webp and `out/run.mp4`.\nAgain: shots/home.png";
    expect(mediaLinks(text)).toEqual([
      { path: "shots/home.png", kind: "image" },
      { path: "shots/settings.webp", kind: "image" },
      { path: "out/run.mp4", kind: "video" },
    ]);
  });

  it("reads absolute, thread-storage and ./ paths, and every listed extension", () => {
    expect(paths("/tmp/a.PNG ./b.jpg $BB_THREAD_STORAGE/c.jpeg ${BB_THREAD_STORAGE}/d.gif e.webp f.mov")).toEqual(["/tmp/a.PNG", "b.jpg", "$BB_THREAD_STORAGE/c.jpeg", "$BB_THREAD_STORAGE/d.gif", "e.webp", "f.mov"]);
  });

  it("leaves out web URLs, image embeds bb already draws, other extensions and code blocks", () => {
    const text = [
      "A web image https://example.com/x.png and [remote](https://example.com/y.png).",
      "![embedded](shots/embedded.png)",
      "notes.txt, build.log, archive.png.zip, folder.png/inside.txt",
      "```bash",
      "cp shots/in-fence.png out/",
      "```",
      "Real one: shots/real.png.",
    ].join("\n");
    expect(paths(text)).toEqual(["shots/real.png"]);
  });

  it("cleans link targets: angle brackets, titles, file URLs, escapes, line suffixes", () => {
    expect(cleanTarget("<shots/with space.png>")).toBe("shots/with space.png");
    expect(cleanTarget('shots/a.png "A title"')).toBe("shots/a.png");
    expect(cleanTarget("file:///Users/me/a.png")).toBe("/Users/me/a.png");
    expect(cleanTarget("shots/my%20shot.png")).toBe("shots/my shot.png");
    expect(cleanTarget("shots/a.png:12:4")).toBe("shots/a.png");
    expect(cleanTarget("shots/a.png#top")).toBe("shots/a.png");
    expect(cleanTarget("https://example.com/a.png")).toBeNull();
    expect(cleanTarget("~/a.png")).toBeNull();
    expect(paths("[spaced](<shots/with space.png>)")).toEqual(["shots/with space.png"]);
  });

  it("reads no file from a link markdown doesn't parse", () => {
    expect(paths("[shot](a b.png) and c.png")).toEqual(["c.png"]);
  });

  it("reads at most MAX_LINKS links from one reply", () => {
    const text = Array.from({ length: MAX_LINKS + 20 }, (_, i) => `s/${i}.png`).join(" ");
    expect(mediaLinks(text)).toHaveLength(MAX_LINKS);
  });

  it("knows the files the reply's own Iris cards already show", () => {
    const text = 'Here:\n```iris\n<Image src="$BB_THREAD_STORAGE/a.png" />\n<Compare images={["b-before.png", { src: \'b-after.png\' }]} />\n```\nand c.png';
    expect([...pathsInCards("m1", text)].sort()).toEqual(["$BB_THREAD_STORAGE/a.png", "b-after.png", "b-before.png"]);
    expect(paths(text)).toEqual(["c.png"]);
  });
});

describe("before and after pairs", () => {
  it("pairs x-before and x-after in one folder, and before/ and after/ folders", () => {
    expect(pairKey("shots/home-before.png")).toMatchObject({ side: "before", label: "home" });
    expect(pairKey("shots/home_after.png")?.key).toBe(pairKey("shots/home-before.png")?.key);
    expect(pairKey("run/before/home.png")).toMatchObject({ side: "before", label: "home" });
    expect(pairKey("run/after/home.png")?.key).toBe(pairKey("run/before/home.png")?.key);
    expect(pairKey("shots/home.png")).toBeNull();
    expect(pairKey("before.png")).toBeNull();
  });

  it("makes one tile per pair where its first file stood, and singles for the rest", () => {
    const items = paths("a.png home-after.png b.png home-before.png before/x.png after/x.png after/y.png").map((p) => ({ path: p, kind: "image" as const }));
    const tiles = mediaTiles(items);
    expect(tiles.map((t) => (t.kind === "pair" ? `pair:${t.before.path}|${t.after.path}` : t.item.path))).toEqual(["a.png", "pair:home-before.png|home-after.png", "b.png", "pair:before/x.png|after/x.png", "after/y.png"]);
  });

  it("keeps a third file with a pair's key single, with no duplicate pair", () => {
    const tiles = mediaTiles(["x-before.png", "x-after.png", "x_before.png"].map((p) => ({ path: p, kind: "image" as const })));
    expect(tiles.map((t) => (t.kind === "pair" ? "pair" : t.item.path))).toEqual(["pair", "x_before.png"]);
  });

  it("never pairs an image with a video, or a lone side", () => {
    const tiles = mediaTiles([
      { path: "a-before.png", kind: "image" },
      { path: "a-after.mp4", kind: "video" },
    ]);
    expect(tiles.every((t) => t.kind === "single")).toBe(true);
  });

  it("opens a pair as a side-by-side Compare card that compiles", () => {
    const src = compareSource('shots/a "q"-before.png', "shots/a-after.png");
    expect(src).toContain('mode="side"');
    expect(compile(src).error).toBeFalsy();
  });
});

describe("strip layout", () => {
  it("draws at most a dozen tiles, then counts the rest", () => {
    expect(stripLayout([1, 2, 3])).toEqual({ shown: [1, 2, 3], more: 0 });
    const many = Array.from({ length: 15 }, (_, i) => i);
    expect(stripLayout(many)).toEqual({ shown: many.slice(0, MAX_TILES), more: 3 });
    expect(stripLayout(many.slice(0, MAX_TILES)).more).toBe(0);
  });

  it("keeps an answer only while settled, for the same reply version, with live URLs", () => {
    const ok = { ok: true as const, items: [], settled: true, expiresAtMs: 10_000_000 };
    expect(answerFresh({ seq: 4, result: ok }, 4, 0)).toBe(true);
    expect(answerFresh({ seq: 4, result: ok }, 5, 0)).toBe(false);
    expect(answerFresh({ seq: 4, result: { ...ok, settled: false } }, 4, 0)).toBe(false);
    expect(answerFresh({ seq: 4, result: ok }, 4, 10_000_000)).toBe(false);
    expect(answerFresh({ seq: 4, result: { ok: false, error: "x" } }, 4, 0)).toBe(false);
  });
});

describe("the server read", () => {
  let tmp: string;
  let ws: string;
  let storage: string;
  beforeAll(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "iris-strip-"));
    ws = path.join(tmp, "ws");
    storage = path.join(tmp, "storage", "thr_a");
    mkdirSync(path.join(ws, "shots"), { recursive: true });
    mkdirSync(storage, { recursive: true });
    writeFileSync(path.join(ws, "shots", "a.png"), "png");
    writeFileSync(path.join(storage, "b.png"), "png");
  });
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  type R = { id: string; role: "assistant" | "user"; text: string };
  function setup(opts: { text: string; role?: "assistant" | "user"; after?: number; status?: string; enabled?: boolean; rows?: R[] }) {
    const fake = fakeBb();
    fake.threads.set("thr_a", { id: "thr_a", projectId: "p", environment: { id: "env", path: ws, hostId: "host_local" }, storage });
    // The thread's messages; msg_1 is the one asked for, followed by `after` more.
    const rows: R[] = opts.rows ?? [{ id: "msg_1", role: opts.role ?? "assistant", text: opts.text }, ...Array.from({ length: opts.after ?? 1 }, (_, i) => ({ id: `next_${i}`, role: "user" as const, text: "" }))];
    let reads = 0;
    fake.override("threads.message", ((args: { threadId: string; seq: number; before?: number; after?: number }) => {
      reads++;
      const at = Math.min(args.seq, rows.length - 1);
      return { message: rows[at], before: rows.slice(Math.max(0, at - (args.before ?? 0)), at), after: rows.slice(at + 1, at + 1 + (args.after ?? 0)) };
    }) as never);
    const get = fake.bb.sdk.threads.get;
    fake.override("threads.get", (async (args: { threadId: string }) => ({ ...(await get(args as never)), status: opts.status ?? "idle" })) as never);
    const strip = createStrip({ bb: fake.bb, files: createFiles(fake.bb), enabled: () => opts.enabled !== false });
    return { strip, reads: () => reads, fake };
  }

  it("answers the linked files with stream URLs, leaving out paths outside the thread", async () => {
    const { strip } = setup({ text: `Shots: shots/a.png, ${storage}/b.png and /etc/secret.png` });
    const r = await strip.messageMedia("thr_a", "msg_1", 0);
    expect(r.ok && r.items.map((i) => i.path)).toEqual(["shots/a.png", `${storage}/b.png`]);
    expect(r.ok && r.items[0].url).toMatch(/^http:\/\/preview\/.+\/shots\/a\.png$/);
    expect(r.ok && r.settled).toBe(true);
  });

  it("reads a settled reply's text once", async () => {
    const { strip, reads } = setup({ text: "shots/a.png" });
    await Promise.all([strip.messageMedia("thr_a", "msg_1", 0), strip.messageMedia("thr_a", "msg_1", 0)]);
    await strip.messageMedia("thr_a", "msg_1", 0);
    expect(reads()).toBe(1);
  });

  it("asks again while the thread's latest reply may still stream", async () => {
    const { strip, reads } = setup({ text: "shots/a.png", after: 0, status: "active" });
    const r = await strip.messageMedia("thr_a", "msg_1", 0);
    expect(r.ok && r.settled).toBe(false);
    await strip.messageMedia("thr_a", "msg_1", 0);
    expect(reads()).toBe(2);
  });

  it("reads a screenful of replies with one read, and never caches the running thread's last reply", async () => {
    const rows: R[] = [
      { id: "m0", role: "assistant", text: "shots/a.png" },
      { id: "m1", role: "user", text: "more" },
      { id: "m2", role: "assistant", text: `${storage}/b.png` },
      { id: "m3", role: "assistant", text: "shots/a.png, still going" },
    ];
    const { strip, reads } = setup({ text: "", rows, status: "active" });
    const r0 = await strip.messageMedia("thr_a", "m0", 0);
    expect(r0.ok && r0.items.map((i) => i.path)).toEqual(["shots/a.png"]);
    const r2 = await strip.messageMedia("thr_a", "m2", 2);
    expect(r2.ok && r2.settled).toBe(true);
    expect(reads()).toBe(1);
    const r3 = await strip.messageMedia("thr_a", "m3", 3);
    expect(r3.ok && r3.settled).toBe(false);
    await strip.messageMedia("thr_a", "m3", 3);
    expect(reads()).toBe(3);
  });

  it("treats a turn that starts during the read as running", async () => {
    const { strip, fake } = setup({ text: "shots/a.png", after: 0 });
    let n = 0;
    fake.override("threads.get", (async () => ({ id: "thr_a", projectId: "p", deletedAt: null, environment: { id: "env", path: ws, hostId: "host_local" }, status: n++ === 0 ? "idle" : "active" })) as never);
    const r = await strip.messageMedia("thr_a", "msg_1", 0);
    expect(r.ok && r.settled).toBe(false);
  });

  it("matches a card's workspace path with a reply's absolute link to the same file", async () => {
    const text = `\`\`\`iris\n<Image src="shots/a.png" />\n\`\`\`\nSee ${ws}/shots/a.png`;
    expect(await setup({ text }).strip.messageMedia("thr_a", "msg_1", 0)).toMatchObject({ ok: true, items: [] });
  });

  it("draws nothing for a person's message, a moved seq, files a card shows, or with the setting off", async () => {
    expect(await setup({ text: "shots/a.png", role: "user" }).strip.messageMedia("thr_a", "msg_1", 0)).toMatchObject({ ok: true, items: [] });
    expect(await setup({ text: "shots/a.png" }).strip.messageMedia("thr_a", "msg_other", 7)).toMatchObject({ ok: true, items: [], settled: false });
    const card = `\`\`\`iris\n<Image src="$BB_THREAD_STORAGE/b.png" />\n\`\`\`\nAlso ${storage}/b.png`;
    expect(await setup({ text: card }).strip.messageMedia("thr_a", "msg_1", 0)).toMatchObject({ ok: true, items: [] });
    const off = setup({ text: "shots/a.png", enabled: false });
    expect(await off.strip.messageMedia("thr_a", "msg_1", 0)).toMatchObject({ ok: true, items: [] });
    expect(off.reads()).toBe(0);
  });
});
