// Modified for Ratul's Iris fork. See NOTICE.
// Which threads learn how much Iris: the rule as a pure function over every kind of thread, the
// visibility cache behind it, and the whole plugin answering bb's configure call.
import { describe, expect, it } from "vitest";
import plugin from "../server";
import { createVisibilityCache, reachFor, workersOf, type Reach, type Rollout, type Visibility, type Workers } from "../server/reach";
import { REPORT_TOOL_NAMES, TOOL_NAMES } from "../server/tools";
import { fullInstructions, reportInstructions } from "../core/prompt";
import { fakeBb } from "./server-fake";

const rollout = (over: Partial<Rollout> = {}): Rollout => ({ workers: "reports", trialOnly: false, skipPlugins: new Set(), ...over });
const ctx = (over: { parent?: string | null; plugin?: string | null; meta?: Record<string, unknown> } = {}) => ({
  thread: { id: "thr_x", parentThreadId: over.parent ?? null },
  origin: { pluginId: over.plugin ?? null },
  pluginMetadata: over.meta ?? {},
});

describe("reach rule", () => {
  // [thread, visibility, workers setting, expected]
  const top = ctx();
  const child = ctx({ parent: "thr_p" });
  const matrix: [string, ReturnType<typeof ctx>, Visibility | undefined, Workers, Reach][] = [
    ["top-level visible", top, "visible", "reports", "full"],
    ["top-level hidden", top, "hidden", "reports", "none"],
    ["top-level, visibility not known yet", top, undefined, "reports", "full"],
    ["visible child, workers reports", child, "visible", "reports", "reports"],
    ["visible child, workers full", child, "visible", "full", "full"],
    ["visible child, workers off", child, "visible", "off", "none"],
    ["child, visibility not known yet", child, undefined, "reports", "reports"],
    ["hidden child, workers reports", child, "hidden", "reports", "none"],
    ["hidden child, workers full", child, "hidden", "full", "none"],
    ["hidden child, workers off", child, "hidden", "off", "none"],
    ["audience person, child", ctx({ parent: "thr_p", meta: { audience: "person" } }), "visible", "off", "full"],
    ["audience person, hidden", ctx({ meta: { audience: "person" } }), "hidden", "off", "full"],
    ["audience agent, top-level", ctx({ meta: { audience: "agent" } }), "visible", "full", "none"],
    ["audience agent, child, workers full", ctx({ parent: "thr_p", meta: { audience: "agent" } }), "visible", "full", "none"],
    ["trial child", ctx({ parent: "thr_p", meta: { iris: "trial" } }), "visible", "off", "full"],
    ["trial child of a hidden thread", ctx({ parent: "thr_p", meta: { iris: "trial" } }), "hidden", "off", "full"],
    ["skipped plugin, top-level", ctx({ plugin: "helper" }), "visible", "full", "none"],
    ["skipped plugin, child", ctx({ parent: "thr_p", plugin: "helper" }), "visible", "full", "none"],
    ["other plugin, top-level", ctx({ plugin: "side-chat" }), "visible", "reports", "full"],
  ];
  for (const [name, context, visibility, workers, want] of matrix) {
    it(`${name}: ${want}`, () => {
      expect(reachFor(context, rollout({ workers, skipPlugins: new Set(["helper"]) }), visibility)).toBe(want);
    });
  }

  it("keeps the trial rollout to trial threads, whatever else they are", () => {
    const trial = rollout({ trialOnly: true, workers: "full" });
    expect(reachFor(ctx(), trial, "visible")).toBe("none");
    expect(reachFor(ctx({ meta: { audience: "person" } }), trial, "visible")).toBe("none");
    expect(reachFor(ctx({ parent: "thr_p" }), trial, "visible")).toBe("none");
    expect(reachFor(ctx({ meta: { iris: "trial" } }), trial, "hidden")).toBe("full");
  });

  it("reads the workers setting, an older boolean included", () => {
    expect(workersOf("off")).toBe("off");
    expect(workersOf("reports")).toBe("reports");
    expect(workersOf("full")).toBe("full");
    expect(workersOf(true)).toBe("full");
    expect(workersOf(false)).toBe("reports");
    expect(workersOf(undefined)).toBe("reports");
    expect(workersOf("nonsense")).toBe("reports");
  });
});

describe("visibility cache", () => {
  it("reads a thread it doesn't know once, and knows it after", async () => {
    const reads: string[] = [];
    const cache = createVisibilityCache(async (id) => (reads.push(id), { id, visibility: "hidden" }));
    expect(cache.visibilityOf("thr_a", null)).toBeUndefined();
    expect(cache.visibilityOf("thr_a", null)).toBeUndefined();
    await cache.pending();
    expect(reads).toEqual(["thr_a"]);
    expect(cache.visibilityOf("thr_a", null)).toBe("hidden");
  });

  it("gives an unknown child its hidden parent's visibility", () => {
    const cache = createVisibilityCache(() => new Promise(() => undefined));
    cache.note({ id: "thr_p", visibility: "hidden" });
    expect(cache.visibilityOf("thr_c", "thr_p")).toBe("hidden");
    cache.note({ id: "thr_q", visibility: "visible" });
    expect(cache.visibilityOf("thr_d", "thr_q")).toBeUndefined();
    // The child's own record wins over its parent's.
    cache.note({ id: "thr_c", visibility: "visible" });
    expect(cache.visibilityOf("thr_c", "thr_p")).toBe("visible");
  });

  it("passes a hidden thread's visibility down to grandchildren the cache hasn't heard of", () => {
    const cache = createVisibilityCache(() => new Promise(() => undefined));
    cache.note({ id: "thr_g", visibility: "hidden" });
    expect(cache.visibilityOf("thr_c", "thr_g")).toBe("hidden");
    expect(cache.visibilityOf("thr_gc", "thr_c")).toBe("hidden");
    // The child's own record replaces the guess, even from a read that started earlier.
    const at = cache.stamp();
    cache.note({ id: "thr_c", visibility: "visible" }, at);
    expect(cache.visibilityOf("thr_c", "thr_g")).toBe("visible");
  });

  it("keeps an event's news over a read that started before it", async () => {
    let answer!: (t: { id: string; visibility: string }) => void;
    const cache = createVisibilityCache(() => new Promise((r) => (answer = r)));
    expect(cache.visibilityOf("thr_a", null)).toBeUndefined();
    await Promise.resolve();
    cache.note({ id: "thr_a", visibility: "visible" });
    answer({ id: "thr_a", visibility: "hidden" });
    await cache.pending();
    expect(cache.visibilityOf("thr_a", null)).toBe("visible");
    // A list read that started earlier loses to the event too.
    const at = cache.stamp();
    cache.note({ id: "thr_b", visibility: "hidden" });
    cache.note({ id: "thr_b", visibility: "visible" }, at);
    expect(cache.visibilityOf("thr_b", null)).toBe("hidden");
  });

  it("follows a change and forgets archived threads", () => {
    const cache = createVisibilityCache(() => new Promise(() => undefined));
    cache.note({ id: "thr_a", visibility: "hidden" });
    cache.note({ id: "thr_a", visibility: "visible" });
    expect(cache.visibilityOf("thr_a", null)).toBe("visible");
    cache.forget("thr_a");
    expect(cache.visibilityOf("thr_a", null)).toBeUndefined();
  });

  it("survives a failed read and records without a visibility", async () => {
    const cache = createVisibilityCache(async () => {
      throw new Error("bb is restarting");
    });
    expect(cache.visibilityOf("thr_a", null)).toBeUndefined();
    await cache.pending();
    expect(cache.visibilityOf("thr_a", null)).toBeUndefined();
    cache.note({ id: "thr_b" });
    cache.note({ id: "thr_b", visibility: "sideways" });
    expect(cache.size()).toBe(0);
  });

  it("stays bounded, dropping the threads it heard of longest ago", () => {
    const cache = createVisibilityCache(() => new Promise(() => undefined), 3);
    for (const id of ["a", "b", "c"]) cache.note({ id, visibility: "hidden" });
    cache.note({ id: "a", visibility: "hidden" });
    cache.note({ id: "d", visibility: "hidden" });
    expect(cache.size()).toBe(3);
    expect(cache.visibilityOf("b", null)).toBeUndefined();
    expect(cache.visibilityOf("a", null)).toBe("hidden");
  });
});

describe("configure", () => {
  async function start(settings: Record<string, unknown> = {}) {
    const fake = fakeBb({ settings });
    await plugin(fake.bb);
    const configure = (over: Parameters<typeof ctx>[0] & { id?: string } = {}) => {
      const c = ctx(over);
      return fake.configure!({ ...c, thread: { ...c.thread, id: over.id ?? "thr_x" } });
    };
    return { fake, configure };
  }

  it("defaults to concise instructions and keeps the catalog available on request", async () => {
    const { fake, configure } = await start();
    expect(configure()).toEqual({ tools: TOOL_NAMES, skills: ["iris-preview"], instructions: fullInstructions("balanced") });
    const eager = await start({ stance: "eager" });
    expect(eager.configure().instructions).toBe(fullInstructions("eager"));
    for (const t of fake.tools.values()) expect(t.instructions, t.name).toBeUndefined();
  });

  it("gives a visible child the report set by default: two tools and the short instructions", async () => {
    const { configure } = await start();
    const r = configure({ parent: "thr_p" });
    expect(r).toEqual({ tools: REPORT_TOOL_NAMES, skills: ["iris-preview"], instructions: reportInstructions() });
    expect(r.instructions!.length).toBeLessThan(fullInstructions("eager").length / 4);
  });

  it("follows each workers value, an older boolean included", async () => {
    const tools = async (workers: unknown) => (await start(workers === undefined ? {} : { workers })).configure({ parent: "thr_p" }).tools;
    expect(await tools("off")).toEqual([]);
    expect(await tools("reports")).toEqual(REPORT_TOOL_NAMES);
    expect(await tools("full")).toEqual(TOOL_NAMES);
    expect(await tools(true)).toEqual(TOOL_NAMES);
    expect(await tools(false)).toEqual(REPORT_TOOL_NAMES);
    expect(await tools(undefined)).toEqual(REPORT_TOOL_NAMES);
  });

  it("writes nothing to settings at load: bb gives a select its default when an older boolean was stored", async () => {
    expect((await start({ workers: "reports" })).fake.settingsWrites).toEqual([]);
    expect((await start({})).fake.settingsWrites).toEqual([]);
  });

  it("applies a settings change to the next thread without a reload", async () => {
    const { fake, configure } = await start();
    for (const fn of fake.settingsListeners) fn({ workers: "off", rollout: "everywhere", skipPlugins: "", webLookups: true, stance: "eager" }, {});
    expect(configure({ parent: "thr_p" }).tools).toEqual([]);
    for (const fn of fake.settingsListeners) fn({ workers: "full", rollout: "everywhere", skipPlugins: "helper", webLookups: true, stance: "eager" }, {});
    expect(configure({ parent: "thr_p" }).tools).toEqual(TOOL_NAMES);
    expect(configure({ plugin: "helper" }).tools).toEqual([]);
  });

  it("learns a hidden thread from bb's events and teaches it nothing", async () => {
    const { fake, configure } = await start();
    await fake.emit("thread.created", { thread: { id: "thr_h", parentThreadId: null, visibility: "hidden" } });
    expect(configure({ id: "thr_h" })).toEqual({ tools: [], skills: [] });
    // Its children inherit it, even before their own record arrives.
    expect(configure({ id: "thr_hc", parent: "thr_h" })).toEqual({ tools: [], skills: [] });
    // A thread shown later learns Iris from its next session.
    await fake.emit("experimental_thread.events", { thread: { id: "thr_h", parentThreadId: null, visibility: "visible" }, sequence: 4 });
    expect(configure({ id: "thr_h" }).tools).toEqual(TOOL_NAMES);
  });

  it("treats a thread it hasn't heard of as visible, and reads it for next time", async () => {
    const { fake, configure } = await start();
    fake.threads.set("thr_new", { id: "thr_new", projectId: "prj_1", visibility: "hidden" });
    expect(configure({ id: "thr_new" }).tools).toEqual(TOOL_NAMES);
    await new Promise((r) => setTimeout(r, 0));
    expect(fake.calls.filter((c) => c.method === "threads.get")).toEqual([{ method: "threads.get", args: { threadId: "thr_new" } }]);
    expect(configure({ id: "thr_new" })).toEqual({ tools: [], skills: [] });
  });

  it("reads open threads, hidden ones included, once at load", async () => {
    const { fake, configure } = await start();
    fake.threads.set("thr_bot", { id: "thr_bot", projectId: "prj_1", visibility: "hidden" });
    fake.threads.set("thr_old", { id: "thr_old", projectId: "prj_1", visibility: "hidden", archivedAt: 1 });
    const stop = new AbortController();
    const running = fake.services.get("thread-visibility")!.start(stop.signal);
    await new Promise((r) => setTimeout(r, 0));
    expect(fake.calls.find((c) => c.method === "threads.list")?.args).toMatchObject({ includeHidden: true, archived: false });
    expect(configure({ id: "thr_bot" })).toEqual({ tools: [], skills: [] });
    // An archived thread isn't kept: it is read when it next starts.
    expect(configure({ id: "thr_old" }).tools).toEqual(TOOL_NAMES);
    stop.abort();
    await running;
  });

  it("reads no thread the rule settles without its visibility", async () => {
    const { fake, configure } = await start();
    configure({ id: "thr_bot", meta: { audience: "agent" } });
    configure({ id: "thr_try", meta: { iris: "trial" } });
    await new Promise((r) => setTimeout(r, 0));
    expect(fake.calls.filter((c) => c.method === "threads.get")).toEqual([]);
  });

  it("never throws into bb: a broken context or a failing read teaches nothing or falls back", async () => {
    const { fake, configure } = await start();
    fake.override("threads.get", () => Promise.reject(new Error("offline")));
    expect(configure({ id: "thr_q" }).tools).toEqual(TOOL_NAMES);
    expect(fake.configure!({ thread: { id: "thr_z", parentThreadId: null } } as never)).toEqual({ tools: [], skills: [] });
  });
});
