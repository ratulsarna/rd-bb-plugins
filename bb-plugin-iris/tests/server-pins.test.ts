import { describe, expect, it } from "vitest";
import { createFiles } from "../server/files";
import { createChecks } from "../server/checks";
import { createPins, legacyPinKey, pinsKey } from "../server/pins";
import { fakeBb } from "./server-fake";

function setup() {
  const fake = fakeBb();
  fake.threads.set("thr_a", { id: "thr_a", projectId: "prj_1", title: "Build thread" });
  const files = createFiles(fake.bb);
  const bbData = { read: async () => ({ ok: true as const, value: { status: "idle" } }) };
  const checks = createChecks({ bb: fake.bb, files, bbData });
  const pins = createPins({ bb: fake.bb, files, checks, now: () => 1000 });
  return { fake, files, checks, pins };
}

const card = (title: string, body = "<Text>ok</Text>") => `<Card title="${title}">\n  ${body}\n</Card>`;

describe("pin storage", () => {
  it("writes one row per thread and removes the pre-1.10 key instead of overwriting it", async () => {
    const { fake, pins } = setup();
    fake.kv.set(legacyPinKey("thr_a"), { source: card("Old"), title: "Old" });
    const r = await pins.pinCard("thr_a", { source: card("Build"), by: "agent" });
    expect(r).toMatchObject({ ok: true, pin: { id: "build", title: "Build" } });
    expect(fake.kv.get(pinsKey("thr_a"))).toMatchObject({ pins: [{ id: "old" }, { id: "build" }] });
    expect(fake.kv.has(legacyPinKey("thr_a"))).toBe(false);
    expect(fake.published).toContainEqual({ channel: "iris-pins", payload: { threadId: "thr_a" } });
  });

  it("leaves no row behind when the last pin goes", async () => {
    const { fake, pins } = setup();
    await pins.pinCard("thr_a", { source: card("Build"), by: "agent" });
    await pins.unpinCards("thr_a", "build", false);
    expect(fake.kv.has(pinsKey("thr_a"))).toBe(false);
    await pins.pinCard("thr_a", { source: card("Build"), by: "agent" });
    await pins.unpinCards("thr_a", undefined, true);
    expect([...fake.kv.keys()].filter((k) => k.startsWith("state:pin"))).toEqual([]);
    expect(await pins.readPins("thr_a")).toEqual([]);
  });

  it("refuses a pin that would take the thread's row past bb's 256 KB limit, and writes nothing", async () => {
    const { fake, pins } = setup();
    // Four pins of about 60 KB each fit; a fifth would make about 300 KB.
    for (const t of ["One", "Two", "Three", "Four"]) expect(await pins.pinCard("thr_a", { source: card(t, `<Text>${"x".repeat(60_000)}</Text>`), by: "agent" })).toMatchObject({ ok: true });
    const before = JSON.stringify(fake.kv.get(pinsKey("thr_a")));
    const r = await pins.pinCard("thr_a", { source: card("Five", `<Text>${"y".repeat(60_000)}</Text>`), by: "agent" });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("KB") });
    expect(JSON.stringify(fake.kv.get(pinsKey("thr_a")))).toBe(before);
  });

  it("refuses a card with errors before anything is written", async () => {
    const { fake, pins } = setup();
    const r = await pins.pinCard("thr_a", { source: "<Card title=\"x\"><Nope /></Card>", by: "agent" });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("Nope") });
    expect(fake.kv.has(pinsKey("thr_a"))).toBe(false);
  });

  it("pins a card whose file doesn't exist yet: only its own markup can refuse", async () => {
    const { pins } = setup();
    const r = await pins.pinCard("thr_a", { source: card("Live", '<Metric label="n" value={load("$BB_THREAD_STORAGE/missing.json").n} />'), by: "agent" });
    expect(r.ok).toBe(true);
  });
});

describe("pin alerts", () => {
  it("reads nothing in a round when no pin has an alert", async () => {
    const { fake, pins } = setup();
    await pins.pinCard("thr_a", { source: card("Build"), by: "agent" });
    fake.calls.length = 0;
    expect(await pins.alertRound()).toBe(0);
    expect(fake.calls.filter((c) => c.method === "threads.list")).toEqual([]);
  });

  it("keeps the set of alerting threads current as pins change", async () => {
    const { pins } = setup();
    await pins.pinCard("thr_a", { source: card("Build", '<let status={load("bb:thread").status} />'), by: "agent", alert: { when: 'status == "failed"' } });
    expect(pins.alertingThreads()).toEqual(["thr_a"]);
    await pins.unpinCards("thr_a", undefined, true);
    expect(pins.alertingThreads()).toEqual([]);
  });

  it("finds threads that already had alerts when the server starts", async () => {
    const { fake, pins } = setup();
    fake.kv.set(pinsKey("thr_a"), { pins: [{ id: "build", title: "Build", source: card("Build"), by: "agent", at: 1, alert: { when: "true" } }] });
    expect(await pins.alertRound()).toBe(1);
    expect(pins.alertingThreads()).toEqual(["thr_a"]);
    // The condition holds: the pin fires once, toasts and marks the thread unread.
    expect(fake.published.some((p) => p.channel === "iris-alert")).toBe(true);
    expect(fake.calls.some((c) => c.method === "threads.markUnread")).toBe(true);
    expect(await pins.readPins("thr_a")).toMatchObject([{ alert: { firing: true, since: 1000 } }]);
  });

  it("decides at most four threads at once", async () => {
    const fake = fakeBb();
    const files = createFiles(fake.bb);
    let active = 0;
    let most = 0;
    const bbData = {
      read: async () => {
        active++;
        most = Math.max(most, active);
        await new Promise((r) => setTimeout(r, 20));
        active--;
        return { ok: true as const, value: { status: "idle" } };
      },
    };
    const checks = createChecks({ bb: fake.bb, files, bbData });
    const pins = createPins({ bb: fake.bb, files, checks });
    for (let k = 0; k < 10; k++) {
      const id = `thr_${k}`;
      fake.threads.set(id, { id, projectId: "prj_1" });
      fake.kv.set(pinsKey(id), { pins: [{ id: "s", title: "S", source: card("S", '<let s={load("bb:thread").status} />'), by: "agent", at: 1, alert: { when: 's == "failed"' } }] });
    }
    expect(await pins.alertRound()).toBe(10);
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(4);
  });

  it("skips archived threads' alerts", async () => {
    const { fake, pins } = setup();
    fake.threads.set("thr_a", { id: "thr_a", projectId: "prj_1", archivedAt: 5 });
    fake.kv.set(pinsKey("thr_a"), { pins: [{ id: "build", title: "Build", source: card("Build"), by: "agent", at: 1, alert: { when: "true" } }] });
    expect(await pins.alertRound()).toBe(0);
    expect(await pins.allPins()).toEqual([]);
  });

  it("lists the home page's pins without reading archived threads' rows", async () => {
    const { fake, pins } = setup();
    for (let k = 0; k < 30; k++) {
      const id = `thr_old${k}`;
      fake.threads.set(id, { id, projectId: "prj_1", archivedAt: 5 });
      fake.kv.set(pinsKey(id), { pins: [{ id: "p", title: "Old", source: card("Old"), by: "agent", at: 1 }] });
    }
    fake.threads.set("thr_live", { id: "thr_live", projectId: "prj_1" });
    fake.kv.set(pinsKey("thr_live"), { pins: [{ id: "p", title: "Live", source: card("Live"), by: "agent", at: 2 }] });
    const reads: string[] = [];
    const get = fake.kv.get.bind(fake.kv);
    fake.kv.get = (k: string) => (reads.push(k), get(k));
    const all = await pins.allPins();
    expect(all.map((t) => t.threadId)).toEqual(["thr_live"]);
    expect(reads.some((k) => k.includes("thr_live"))).toBe(true);
    expect(reads.filter((k) => k.includes("thr_old"))).toEqual([]);
  });
});
