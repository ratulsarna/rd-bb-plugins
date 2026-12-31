import { describe, expect, it } from "vitest";
import { MAX_TIMELINE_THREADS, createBbSource } from "../bb-source";
import { TIMELINE_EVENTS, type TimelineEvent, condense, normalizeLanes, settle, spansFromEvents, spanText, summarize, timeTicks, withGaps } from "../core/thread-timeline";
import type { ProjectSource } from "../project-source";
import { fakeBb } from "./server-fake";

const MIN = 60_000;
const T = Date.parse("2026-12-04T09:00:00Z");
let seq = 0;
const ev = (min: number, type: string, data: Record<string, unknown> = {}, turnId: string | null = "t1"): TimelineEvent => ({ seq: ++seq, type, createdAt: T + min * MIN, turnId, data });
const ask = (min: number, id: string, status: string) => ev(min, "system/interaction/lifecycle", { interaction: { id, status } });
const idle = { active: false, waiting: false, failed: false };
const short = (spans: { from: number; to: number | null; state: string }[]) => spans.map((s) => `${s.state} ${(s.from - T) / MIN}-${s.to === null ? "" : (s.to - T) / MIN}`);

describe("spansFromEvents", () => {
  it("reads turns, a question inside one, and the idle after", () => {
    const spans = spansFromEvents([ev(0, "turn/started"), ask(10, "q", "pending"), ask(25, "q", "resolving"), ask(25, "q", "resolved"), ev(40, "turn/completed", { status: "completed" })], idle);
    expect(short(spans)).toEqual(["working 0-10", "waiting 10-25", "working 25-40", "idle 40-"]);
  });
  it("keeps waiting while any question is open, and reads the other question events", () => {
    const spans = spansFromEvents([ev(0, "turn/started"), ask(1, "a", "pending"), ev(2, "system/userQuestion/lifecycle", { interactionId: "b", status: "pending" }), ask(3, "a", "resolved"), ev(5, "system/userQuestion/lifecycle", { interactionId: "b", status: "resolved" })], { ...idle, active: true });
    expect(short(spans)).toEqual(["working 0-1", "waiting 1-5", "working 5-"]);
  });
  it("marks a failed turn until the next one starts", () => {
    const spans = spansFromEvents([ev(0, "turn/started"), ev(5, "turn/completed", { status: "failed" }), ev(9, "turn/started", {}, "t2"), ev(12, "turn/completed", { status: "completed" }, "t2")], idle);
    expect(short(spans)).toEqual(["working 0-5", "failed 5-9", "working 9-12", "idle 12-"]);
  });
  it("ends everything on an interruption", () => {
    expect(short(spansFromEvents([ev(0, "turn/started"), ask(2, "q", "pending"), ev(4, "system/thread/interrupted", {}, null)], idle))).toEqual(["working 0-2", "waiting 2-4", "idle 4-"]);
  });
  it("doesn't run on when bb says the thread stopped without an event", () => {
    expect(short(spansFromEvents([ev(0, "turn/started"), ask(3, "q", "pending"), ask(4, "q", "resolved")], idle))).toEqual(["working 0-3", "waiting 3-4", "idle 4-"]);
    expect(short(spansFromEvents([ev(0, "turn/started"), ask(3, "q", "pending")], { active: false, waiting: true, failed: false }))).toEqual(["working 0-3", "waiting 3-"]);
  });
  it("reads a history that starts mid-turn, and an empty one", () => {
    expect(short(spansFromEvents([ask(0, "q", "resolved"), ev(6, "turn/completed", { status: "completed" })], idle))).toEqual(["working 0-6", "idle 6-"]);
    expect(spansFromEvents([], idle)).toEqual([]);
  });
});

describe("a card's own lanes", () => {
  it("reads synonyms, ISO times and an open end", () => {
    const { lanes, problems } = normalizeLanes([{ title: "A", id: "thr_1", spans: [{ start: "2026-12-04T09:00:00Z", end: "2026-12-04T09:30:00Z", status: "active" }, { from: T + 30 * MIN, state: "blocked" }] }]);
    expect(problems).toEqual([]);
    expect(lanes[0]).toMatchObject({ id: "thr_1", name: "A" });
    expect(short(lanes[0].spans)).toEqual(["working 0-30", "waiting 30-"]);
  });
  it("names what is wrong", () => {
    const { problems, lanes } = normalizeLanes([{ spans: [] }, { name: "B", spans: [{ to: 5 }, { from: T, to: T - 1 }, { from: T, to: T + 1, state: "napping" }] }]);
    expect(problems).toEqual(["thread 1 needs a name", "B, span 1: needs from, a time", "B, span 2: ends before it starts", 'B, span 3: state "napping" must be working, waiting, idle or failed']);
    expect(lanes).toHaveLength(1);
    expect(normalizeLanes(3).problems[0]).toMatch(/needs a list/);
  });
  it("lays a wait over the longer turn it sits in", () => {
    expect(short(settle([{ from: T, to: T + 60 * MIN, state: "working" }, { from: T + 20 * MIN, to: T + 30 * MIN, state: "waiting" }]))).toEqual(["working 0-20", "waiting 20-30", "working 30-60"]);
  });
  it("fills the gaps so they can be read too", () => {
    expect(short(withGaps([{ from: T, to: T + 5 * MIN, state: "working" }, { from: T + 9 * MIN, to: null, state: "working" }], T + 20 * MIN))).toEqual(["working 0-5", "idle 5-9", "working 9-20"]);
  });
});

describe("summary", () => {
  const lanes = normalizeLanes([
    { name: "A", spans: [{ from: T, to: T + 30 * MIN }, { from: T + 50 * MIN, to: T + 60 * MIN }] },
    { name: "B", spans: [{ from: T + 20 * MIN, to: T + 40 * MIN }, { from: T + 40 * MIN, to: T + 55 * MIN, state: "waiting" }] },
  ]).lanes;
  it("counts overlapping work once", () => {
    expect(summarize(lanes, T + 999 * MIN)).toEqual({ from: T, to: T + 60 * MIN, live: false, busy: 50 * MIN, peak: 2, longestWait: { ms: 15 * MIN, lane: "B", open: false }, waited: 15 * MIN });
  });
  it("reaches to now only while something is open", () => {
    const open = normalizeLanes([{ name: "A", spans: [{ from: T, to: null, state: "waiting" }] }]).lanes;
    expect(summarize(open, T + 10 * MIN)).toMatchObject({ to: T + 10 * MIN, live: true, longestWait: { ms: 10 * MIN, open: true } });
    const done = normalizeLanes([{ name: "A", spans: [{ from: T, to: T + MIN }, { from: T + MIN, to: null, state: "idle" }] }]).lanes;
    expect(summarize(done, T + 9999 * MIN)).toMatchObject({ to: T + MIN, live: false });
    expect(summarize([], T)).toBeNull();
  });
  it("joins slivers of work but keeps every wait", () => {
    const many = Array.from({ length: 1000 }, (_, k) => ({ from: T + k * 1000, to: T + k * 1000 + 900, state: "working" as const }));
    expect(condense(many, 200)).toHaveLength(1);
    expect(condense([many[0], { from: T + 900, to: T + 950, state: "waiting" }, many[1]], 5000)).toHaveLength(3);
  });
  it("ticks on round clock times within the count asked for", () => {
    const ticks = timeTicks(T, T + 200 * MIN, 6);
    expect(ticks.length).toBeGreaterThan(1);
    expect(ticks.length).toBeLessThanOrEqual(7);
    for (const t of ticks) expect(new Date(t.t).getMinutes() % 30).toBe(0);
    expect(timeTicks(T, T + 900 * 86_400_000, 5).length).toBeLessThanOrEqual(6);
  });
  it("writes durations", () => {
    expect([30_000, 12 * MIN, 125 * MIN, 120 * MIN, 76 * 60 * MIN].map(spanText)).toEqual(["30 s", "12 min", "2 h 5 min", "2 h", "3 d 4 h"]);
  });
});

describe("bb:threads?timeline=1", () => {
  function setup(rows: Record<string, unknown>[], events: (args: { threadId: string; order?: string; afterSeq?: number; beforeSeq?: number; limit: number }) => unknown[]) {
    const fake = fakeBb();
    fake.threads.set("thr_me", { id: "thr_me", projectId: "prj" });
    fake.override("threads.list", async () => rows.map((r) => ({ projectId: "prj", deletedAt: null, hasPendingInteraction: false, title: r.id, ...r })));
    const calls: { threadId: string; types?: unknown }[] = [];
    // The fake's events area always answers empty: this one answers per thread.
    const threads = fake.bb.sdk.threads as unknown as Record<string, unknown>;
    const sdk = { ...fake.bb.sdk, hosts: fake.bb.sdk.hosts, threads: new Proxy(threads, { get: (t, k: string) => (k === "events" ? { list: async (a: never) => (calls.push(a), events(a)) } : t[k]) }) };
    const source = createBbSource({ ...fake.bb, sdk } as never, {} as ProjectSource);
    return { source, calls };
  }
  const row = (n: number, type: string, data = {}) => ({ id: `e${n}`, seq: n, type, createdAt: T + n * MIN, threadId: "x", scope: { kind: "turn", turnId: "t" }, data });

  it("adds spans, asking only for the events that matter", async () => {
    const { source, calls } = setup([{ id: "thr_a", status: "idle", updatedAt: 1 }], () => [row(2, "turn/completed", { status: "completed" }), row(1, "turn/started")]);
    const r = (await source.read("thr_me", "bb:threads?timeline=1")) as { value: Record<string, unknown>[] };
    expect(r.value[0]).toMatchObject({ id: "thr_a", truncated: false, spans: [{ state: "working", from: T + MIN, to: T + 2 * MIN }, { state: "idle", to: null }] });
    expect(calls).toHaveLength(1);
    expect(calls[0].types).toEqual(TIMELINE_EVENTS);
  });
  it("reads two pages at most and says the rest is missing", async () => {
    const { source, calls } = setup([{ id: "thr_a", status: "idle", updatedAt: 1 }], (a) => Array.from({ length: 100 }, (_, k) => row((a.beforeSeq ?? 1000) - 1 - k, "turn/started")));
    const r = (await source.read("thr_me", "bb:threads?timeline=1")) as { value: Record<string, unknown>[] };
    expect(calls).toHaveLength(2);
    expect(r.value[0].truncated).toBe(true);
  });
  it("caps the threads it reads and keeps going when one fails", async () => {
    const rows = Array.from({ length: 40 }, (_, k) => ({ id: `thr_${k}`, status: "idle", updatedAt: k }));
    const { source, calls } = setup(rows, (a) => {
      if (a.threadId === "thr_39") throw new Error("slow");
      return [row(1, "turn/started"), row(2, "turn/completed")];
    });
    const r = (await source.read("thr_me", "bb:threads?timeline=1")) as { value: Record<string, unknown>[] };
    expect(calls).toHaveLength(MAX_TIMELINE_THREADS);
    // The rest are named, so a card can say how many it leaves out.
    expect(r.value.filter((x) => !x.unread)).toHaveLength(MAX_TIMELINE_THREADS);
    expect(normalizeLanes(r.value)).toMatchObject({ unread: 40 - MAX_TIMELINE_THREADS });
    expect(r.value.find((x) => x.id === "thr_39")?.spans).toBeNull();
    expect(r.value.find((x) => x.id === "thr_38")?.spans).toHaveLength(2);
  });
  it("reports an error when no thread can be read", async () => {
    const { source } = setup([{ id: "thr_a", status: "idle", updatedAt: 1 }], () => {
      throw new Error("down");
    });
    expect(await source.read("thr_me", "bb:threads?timeline=1")).toMatchObject({ ok: false });
  });
});
