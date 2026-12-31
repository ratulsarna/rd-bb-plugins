// The status card: the agent's part (iris_status merges, the card source it writes), bb's part
// (thread state, subthreads, what waits on the person), the age and the stale mark, the tool, and
// bb:waiting.
import { describe, expect, it } from "vitest";
import plugin from "../server";
import { createBbSource } from "../bb-source";
import { check } from "../core/check";
import { normalizePins, pinUpdatedAt, type Pin } from "../core/pins";
import { CardRuntime, compile } from "../core/program";
import {
  STALE_AFTER_MIN,
  STATUS_PIN_ID,
  ageText,
  markCurrent,
  mergeStatus,
  normalizeStatusPart,
  readEta,
  readStatus,
  readSteps,
  readSubthreads,
  readTime,
  readWaiting,
  rollupText,
  statusLine,
  statusSource,
  stepIndex,
  threadState,
  waitingItemOf,
  type StatusPart,
} from "../core/thread-status";
import type { ProjectSource } from "../project-source";
import { fakeBb } from "./server-fake";

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0);
const MIN = 60_000;
const states = (p: { steps: { state: string }[] }) => p.steps.map((s) => s.state);

describe("ageText", () => {
  it("says how long ago in words", () => {
    expect(ageText(NOW - 5_000, NOW)).toBe("just now");
    expect(ageText(NOW - 4 * MIN - 30_000, NOW)).toBe("4 min ago");
    expect(ageText(NOW - 2 * 60 * MIN - 59 * MIN, NOW)).toBe("2 h ago");
    expect(ageText(NOW - 3 * 24 * 60 * MIN, NOW)).toBe("3 d ago");
    expect(ageText(NOW + 10_000, NOW)).toBe("just now");
    expect(ageText(null, NOW)).toBe("");
    expect(ageText(0, NOW)).toBe("");
  });
  it("reads ms, seconds and ISO times", () => {
    expect(readTime(NOW)).toBe(NOW);
    expect(readTime(NOW / 1000)).toBe(NOW);
    expect(readTime(new Date(NOW).toISOString())).toBe(NOW);
    expect(readTime(String(NOW))).toBe(NOW);
    expect(readTime("soon")).toBeNull();
    expect(readTime(-1)).toBeNull();
  });
});

describe("steps", () => {
  it("reads names and {label, state}, mapping common state words", () => {
    expect(readSteps(["A", { label: "B", state: "done" }, { title: "C", status: "running" }, { name: "D", state: "blocked" }, "", { state: "done" }, 4])).toEqual([
      { label: "A", state: "next" },
      { label: "B", state: "done" },
      { label: "C", state: "current" },
      { label: "D", state: "failed" },
    ]);
    expect(readSteps("A")).toEqual([]);
    expect(readSteps(Array.from({ length: 30 }, (_, k) => `s${k}`))).toHaveLength(20);
  });
  it("marks a current step: earlier done, later next, failed and skipped kept", () => {
    const s = readSteps(["A", { label: "B", state: "failed" }, "C", { label: "D", state: "skipped" }, "E"]);
    expect(states({ steps: markCurrent(s, 2) })).toEqual(["done", "failed", "current", "skipped", "next"]);
  });
  it("finds the current step by 1-based number or name", () => {
    const s = readSteps(["Read", "Build", "Test"]);
    expect(stepIndex(s, 2)).toBe(1);
    expect(stepIndex(s, "test")).toBe(2);
    expect(stepIndex(s, "3")).toBe(2);
    expect(stepIndex(s, 0)).toBe(-1);
    expect(stepIndex(s, 4)).toBe(-1);
    expect(stepIndex(s, "Ship")).toBe(-1);
  });
});

describe("mergeStatus (iris_status)", () => {
  it("sets steps with a current one, eta, basis and note", () => {
    const r = mergeStatus(undefined, { steps: ["Read", "Build", "Test", "Review"], current: 2, eta: "about 20 min", basis: "the first step took 12 min", note: "Card draws" }, NOW);
    expect(r).toMatchObject({ ok: true, part: { eta: "about 20 min", basis: "the first step took 12 min", note: "Card draws", at: NOW } });
    expect(r.ok && states(r.part)).toEqual(["done", "current", "next", "next"]);
  });

  it("asks for a note when done has no steps to mark", () => {
    const first = mergeStatus(undefined, { eta: "10 min" }, NOW);
    if (!first.ok) throw new Error(first.error);
    expect(mergeStatus(first.part, { done: true }, NOW)).toEqual({ ok: false, error: "done marks the steps done, and this card has none: give a note saying what finished" });
    expect(mergeStatus(first.part, { done: true, note: "Shipped" }, NOW)).toMatchObject({ ok: true, part: { steps: [], note: "Shipped" } });
  });

  it("keeps what an update leaves out, and moves on by name", () => {
    const first = mergeStatus(undefined, { steps: ["Read", "Build", "Test"], current: 1, eta: "30 min", basis: "a guess", note: "Starting" }, NOW);
    if (!first.ok) throw new Error(first.error);
    const next = mergeStatus(first.part, { current: "Test" }, NOW + 5 * MIN);
    expect(next).toMatchObject({ ok: true, part: { eta: "30 min", basis: "a guess", note: "Starting", at: NOW + 5 * MIN } });
    expect(next.ok && states(next.part)).toEqual(["done", "done", "current"]);
  });

  it("clears with an empty string; a new eta without a basis drops the old basis", () => {
    const first = mergeStatus(undefined, { steps: ["A"], eta: "30 min", basis: "a guess", note: "x" }, NOW);
    if (!first.ok) throw new Error(first.error);
    const cleared = mergeStatus(first.part, { note: "" }, NOW);
    expect(cleared.ok && cleared.part.note).toBeUndefined();
    const newEta = mergeStatus(first.part, { eta: "5 min" }, NOW);
    expect(newEta.ok && [newEta.part.eta, newEta.part.basis]).toEqual(["5 min", undefined]);
    const noEta = mergeStatus(first.part, { eta: "" }, NOW);
    expect(noEta.ok && [noEta.part.eta, noEta.part.basis]).toEqual([undefined, undefined]);
  });

  it("keeps the current step by name when the list is replaced, else starts at the first", () => {
    const first = mergeStatus(undefined, { steps: ["A", "B", "C"], current: "B" }, NOW);
    if (!first.ok) throw new Error(first.error);
    const renamed = mergeStatus(first.part, { steps: ["A", "B", "B2", "C"] }, NOW);
    expect(renamed.ok && states(renamed.part)).toEqual(["done", "current", "next", "next"]);
    const fresh = mergeStatus(first.part, { steps: ["X", "Y"] }, NOW);
    expect(fresh.ok && states(fresh.part)).toEqual(["current", "next"]);
  });

  it("marks every step done and drops the ETA with done", () => {
    const first = mergeStatus(undefined, { steps: ["A", { label: "B", state: "skipped" }, "C"], current: 1, eta: "5 min" }, NOW);
    if (!first.ok) throw new Error(first.error);
    const done = mergeStatus(first.part, { done: true, note: "Pushed" }, NOW);
    expect(done).toMatchObject({ ok: true, part: { note: "Pushed" } });
    expect(done.ok && done.part.eta).toBeUndefined();
    expect(done.ok && states(done.part)).toEqual(["done", "skipped", "done"]);
  });

  it("refuses a current step that isn't there, and an empty status", () => {
    const bad = mergeStatus(undefined, { steps: ["A", "B"], current: 3 }, NOW);
    expect(bad).toMatchObject({ ok: false });
    expect(!bad.ok && bad.error).toContain('"A", "B"');
    expect(mergeStatus(undefined, { current: 1 }, NOW)).toMatchObject({ ok: false, error: "current needs steps: pass steps too" });
    expect(mergeStatus(undefined, {}, NOW)).toMatchObject({ ok: false });
  });

  it("clips long text to its bounds", () => {
    const r = mergeStatus(undefined, { steps: ["x".repeat(300)], note: "n ".repeat(400), eta: "e".repeat(100) }, NOW);
    if (!r.ok) throw new Error(r.error);
    expect(r.part.steps[0].label.length).toBe(120);
    expect(r.part.note?.length).toBeLessThanOrEqual(280);
    expect(r.part.eta?.length).toBe(60);
  });
});

describe("the card source iris_status writes", () => {
  const part: StatusPart = {
    steps: [
      { label: 'Quote " and \\ and </Card> and {x} and ${y}', state: "done" },
      { label: "Build", state: "current" },
    ],
    eta: "about 20 min",
    basis: "the first step took 12 min",
    note: "Line\u2028two",
    at: NOW,
  };

  it("checks clean and gives every value back unchanged", () => {
    const source = statusSource(part);
    expect(check(source).issues.filter((i) => i.severity === "error")).toEqual([]);
    const program = compile(source);
    expect(program.error).toBeFalsy();
    const rt = new CardRuntime(program);
    // One element, and each of its props evaluates back to exactly the value that was written.
    const elements = program.nodes.filter((n) => n.kind === "element") as unknown as { name: string; attrs: { name: string; value: unknown }[] }[];
    expect(elements.map((e) => e.name)).toEqual(["ThreadStatus"]);
    const props = Object.fromEntries(
      elements[0].attrs.map((a) => {
        rt.interp.steps = 0;
        return [a.name, rt.interp.eval(a.value as Parameters<typeof rt.interp.eval>[0], rt.globals)];
      }),
    );
    expect(props).toEqual({ steps: part.steps, eta: { text: "about 20 min", basis: "the first step took 12 min" }, note: part.note, updated: NOW });
    expect(source).toContain(`eta={${JSON.stringify({ text: "about 20 min", basis: "the first step took 12 min" })}}`);
    expect(source).toContain(`updated={${NOW}}`);
    expect(source).not.toContain("compact");
    expect(statusSource(part, { compact: true })).toMatch(/ compact \/>$/);
  });

  it("is kept on the pin and survives storage", () => {
    const stored = { pins: [{ id: STATUS_PIN_ID, title: "Status", source: statusSource(part), by: "agent", at: NOW, status: part }, { id: "x", title: "X", source: "<Card />", by: "agent", at: NOW, status: "junk" }] };
    const pins = normalizePins(stored);
    // Stored text is cleaned as it is read: runs of whitespace, line separators included, become one space.
    expect(pins[0].status).toEqual({ ...part, note: "Line two" });
    expect(pins[1].status).toBeUndefined();
    expect(normalizeStatusPart({ steps: [], at: 1 })).toBeUndefined();
    expect(normalizeStatusPart({ note: "only a note", basis: "no eta" })).toEqual({ steps: [], note: "only a note", at: 0 });
  });
});

describe("bb's part", () => {
  const thread = (status: string, waitingOnYou = false) => ({ id: "thr_0", title: "Main", status, waitingOnYou, context: { used: 412_000, window: 1_000_000, percent: 41.2 }, cost: { amount: 4.82, currency: "USD" } });
  const kid = (id: string, status: string, waitingOnYou = false, updatedAt = NOW - MIN) => ({ id, title: `Kid ${id}`, status, waitingOnYou, updatedAt });
  const steps = [
    { label: "A", state: "done" },
    { label: "B", state: "current" },
    { label: "C", state: "next" },
  ];

  it("maps bb statuses to states", () => {
    expect(threadState({ status: "active" })).toBe("working");
    expect(threadState({ status: "starting" })).toBe("working");
    expect(threadState({ status: "error" })).toBe("failed");
    expect(threadState({ status: "idle" })).toBe("idle");
    expect(threadState({ status: "active", waitingOnYou: true })).toBe("waiting");
    expect(threadState({})).toBe("idle");
  });

  it("orders subthreads: waiting first, then failed, working, idle; newest first within", () => {
    const rows = readSubthreads([kid("a", "idle", false, NOW - 1), kid("b", "active"), kid("c", "error"), kid("d", "idle", true), kid("e", "active", false, NOW - 1)]);
    expect(rows.map((r) => r.id)).toEqual(["d", "c", "e", "b", "a"]);
    expect(readSubthreads("nope")).toEqual([]);
  });

  it("puts this thread's own waiting items first, then the oldest, then undated ones", () => {
    const items = readWaiting([
      { threadId: "k3", threadTitle: "Kid 3", own: false, kind: "input", title: null, since: null },
      { threadId: "k", threadTitle: "Kid", own: false, kind: "approval", title: "Run x", since: NOW - 2 * MIN },
      { threadId: "k2", threadTitle: "Kid 2", own: false, kind: "weird", title: null, since: NOW - 9 * MIN },
      { threadId: "me", threadTitle: "ignored", own: true, kind: "question", title: "Which?", since: NOW - MIN },
    ]);
    expect(items.map((i) => [i.threadId, i.threadTitle, i.kind])).toEqual([
      ["me", null, "question"],
      ["k2", "Kid 2", "input"],
      ["k", "Kid", "approval"],
      ["k3", "Kid 3", "input"],
    ]);
  });

  it("reads working: context, cost, steps and the age", () => {
    const m = readStatus({ thread: thread("active"), threads: [kid("a", "active")], waiting: [], steps, eta: "about 20 min", note: "n", updated: NOW - 3 * MIN }, NOW);
    expect(m).toMatchObject({ state: "working", context: { used: 412_000, window: 1_000_000, percent: 41.2 }, cost: { amount: 4.82, currency: "USD" }, done: 1, currentIndex: 1, eta: "about 20 min", note: "n", age: "3 min ago", stale: false });
    expect(m.rollup).toEqual({ working: 1, waiting: 0, failed: 0, idle: 0, total: 1 });
  });

  it("never marks a finished list stale", () => {
    const finished = [{ label: "A", state: "done" }, { label: "B", state: "skipped" }];
    expect(readStatus({ thread: thread("active"), steps: finished, updated: NOW - 3 * STALE_AFTER_MIN * MIN }, NOW).stale).toBe(false);
  });

  it("turns stale only when the agent's part is old while the thread works", () => {
    const old = NOW - (STALE_AFTER_MIN + 1) * MIN;
    expect(readStatus({ thread: thread("active"), steps, updated: old }, NOW).stale).toBe(true);
    expect(readStatus({ thread: thread("active"), steps, updated: NOW - (STALE_AFTER_MIN - 1) * MIN }, NOW).stale).toBe(false);
    expect(readStatus({ thread: thread("idle"), steps, updated: old }, NOW).stale).toBe(false);
    expect(readStatus({ thread: thread("active", true), steps, updated: old }, NOW).stale).toBe(false);
    expect(readStatus({ thread: thread("active"), updated: old }, NOW).stale).toBe(false);
    expect(readStatus({ thread: thread("active"), steps, updated: NOW - 3 * MIN, staleAfter: 2 }, NOW).stale).toBe(true);
  });

  it("reads waiting: the thread's own, or what waits while it rests", () => {
    expect(readStatus({ thread: thread("active", true), threads: [] }, NOW).state).toBe("waiting");
    const resting = readStatus({ thread: thread("idle"), threads: [kid("a", "idle", true)], waiting: [{ threadId: "a", threadTitle: "Kid a", kind: "question", title: "Which?" }] }, NOW);
    expect(resting.state).toBe("waiting");
    expect(resting.waiting).toHaveLength(1);
    // A working thread stays "working" while a subthread waits; the waiting list still shows it.
    const working = readStatus({ thread: thread("active"), threads: [kid("a", "idle", true)], waiting: [{ threadId: "a", kind: "question", title: "Which?" }] }, NOW);
    expect(working.state).toBe("working");
    expect(working.waiting).toHaveLength(1);
  });

  it("falls back to bb's waiting flags when bb:waiting isn't there", () => {
    const m = readStatus({ thread: thread("idle", true), threads: [kid("a", "idle", true), kid("b", "active")] }, NOW);
    expect(m.waiting.map((w) => [w.threadId, w.threadTitle, w.title])).toEqual([
      ["thr_0", null, null],
      ["a", "Kid a", null],
    ]);
  });

  it("reads failed, done and idle", () => {
    expect(readStatus({ thread: thread("error"), steps }, NOW).state).toBe("failed");
    expect(readStatus({ thread: thread("idle"), steps: [{ label: "A", state: "done" }, { label: "B", state: "failed" }] }, NOW).state).toBe("failed");
    expect(readStatus({ thread: thread("idle"), threads: [kid("a", "error")], waiting: [] }, NOW).state).toBe("failed");
    expect(readStatus({ thread: thread("idle"), threads: [kid("a", "active")], waiting: [], steps: [{ label: "A", state: "done" }] }, NOW).state).toBe("working");
    expect(readStatus({ thread: thread("idle"), threads: [], waiting: [], steps: [{ label: "A", state: "done" }, { label: "B", state: "skipped" }] }, NOW).state).toBe("done");
    expect(readStatus({ thread: thread("idle"), steps }, NOW).state).toBe("idle");
    expect(readStatus({ thread: thread("idle") }, NOW).state).toBe("idle");
  });

  it("reads an ETA as text, minutes or {text, basis}", () => {
    expect(readEta("about 20 min")).toEqual({ text: "about 20 min", basis: null });
    expect(readEta(15)).toEqual({ text: "15 min", basis: null });
    expect(readEta({ text: "20 min", basis: "2 of 5 steps took 25 min" })).toEqual({ text: "20 min", basis: "2 of 5 steps took 25 min" });
    expect(readEta({ basis: "no text" })).toEqual({ text: null, basis: null });
    expect(readStatus({ eta: { text: "x", basis: "y" } }, NOW)).toMatchObject({ eta: "x", basis: "y" });
  });

  it("says what it couldn't read, and reads nothing it wasn't given", () => {
    const m = readStatus({}, NOW, { thread: "this thread isn't available", threads: "bb is restarting" });
    expect(m.problems).toEqual(["this thread's state: this thread isn't available", "subthreads: bb is restarting"]);
    expect(m).toMatchObject({ state: "idle", context: null, cost: null, age: "", stale: false, threadState: null });
  });

  it("sums it up in one line and a roll-up", () => {
    const m = readStatus({ thread: thread("idle", true), threads: [kid("a", "active"), kid("b", "idle", true), kid("c", "error"), kid("d", "idle")], steps, eta: "20 min" }, NOW);
    expect(statusLine(m)).toBe("Step 2 of 3: B, ETA 20 min, 2 waiting on you, 1 subthread working");
    expect(rollupText(m.rollup)).toBe("1 working, 1 waiting on you, 1 failed, 1 idle");
  });
});

describe("pinned cards' age", () => {
  const pin = (over: Partial<Pin>): Pin => ({ id: "p", title: "P", source: "<Card />", by: "agent", at: NOW - 4 * MIN, ...over });
  it("is when a source pin was set, or when a file pin's file last changed", () => {
    expect(pinUpdatedAt(pin({}))).toBe(NOW - 4 * MIN);
    expect(pinUpdatedAt(pin({ at: 0 }))).toBeNull();
    expect(pinUpdatedAt(pin({ source: undefined, file: "status.iris" }), NOW - MIN)).toBe(NOW - MIN);
    // Until bb says when the file changed, a file pin claims no age: pinning it is not updating it.
    expect(pinUpdatedAt(pin({ source: undefined, file: "status.iris" }), null)).toBeNull();
    expect(ageText(pinUpdatedAt(pin({})), NOW)).toBe("4 min ago");
  });
});

describe("bb's pending interactions as waiting items", () => {
  it("titles questions, approvals, plans and plugin pickers", () => {
    const q = (questions: unknown[]) => ({ status: "pending", createdAt: NOW, payload: { kind: "user_question", questions } });
    expect(waitingItemOf(q([{ prompt: "Which layout?", shortLabel: "Layout" }]))).toEqual({ kind: "question", title: "Which layout?", since: NOW });
    expect(waitingItemOf(q([{ prompt: "One?" }, { prompt: "Two?" }, { prompt: "Three?" }]))?.title).toBe("One? (and 2 more)");
    expect(waitingItemOf(q([{ shortLabel: "Only a label" }]))?.title).toBe("Only a label");
    const approval = (subject: unknown, reason: string | null = null) => ({ status: "pending", createdAt: NOW, payload: { kind: "approval", reason, subject, availableDecisions: [] } });
    expect(waitingItemOf(approval({ kind: "command", command: "npm   publish" }))).toEqual({ kind: "approval", title: "Run npm publish", since: NOW });
    expect(waitingItemOf(approval({ kind: "file_change", writeScope: "src/" }))?.title).toBe("Change files in src/");
    expect(waitingItemOf(approval({ kind: "file_change", writeScope: null }))?.title).toBe("Change files");
    expect(waitingItemOf(approval({ kind: "permission_grant", toolName: "Bash" }))?.title).toBe("Grant permissions to Bash");
    expect(waitingItemOf(approval({ kind: "plan", plan: "..." }))).toEqual({ kind: "plan", title: "Approve the plan", since: NOW });
    expect(waitingItemOf(approval({ kind: "tool_use", tool: "deploy", presentation: { title: "Deploy to staging" } }))?.title).toBe("Deploy to staging");
    expect(waitingItemOf(approval({ kind: "tool_use", tool: "deploy", presentation: {} }))?.title).toBe("Use deploy");
    expect(waitingItemOf(approval({ kind: "other" }, "Needs a look"))?.title).toBe("Needs a look");
    expect(waitingItemOf({ status: "pending", createdAt: NOW, payload: { kind: "plugin", title: "Pick a layout", data: {} } })).toEqual({ kind: "input", title: "Pick a layout", since: NOW });
    expect(waitingItemOf({ status: "resolved", payload: { kind: "plugin", title: "x" } })).toBeNull();
    expect(waitingItemOf(q([{ prompt: "x".repeat(400) }]))?.title?.length).toBe(160);
  });
});

describe("bb:waiting", () => {
  function setup() {
    const fake = fakeBb();
    fake.threads.set("thr_a", { id: "thr_a", projectId: "prj_1", title: "Main" });
    fake.threads.set("thr_b", { id: "thr_b", projectId: "prj_1", parentThreadId: "thr_a", title: "Kid B" });
    fake.threads.set("thr_c", { id: "thr_c", projectId: "prj_1", parentThreadId: "thr_a", title: "Kid C" });
    fake.threads.set("thr_x", { id: "thr_x", projectId: "prj_2", parentThreadId: "thr_a", title: "Elsewhere" });
    return { fake, source: createBbSource(fake.bb, {} as ProjectSource) };
  }
  const question = (prompt: string, createdAt: number) => ({ status: "pending", createdAt, payload: { kind: "user_question", questions: [{ prompt }] } });

  it("lists this thread's own, then waiting subthreads' items, only in its project", async () => {
    const { fake, source } = setup();
    fake.override("threads.list", async () => [
      { id: "thr_b", projectId: "prj_1", title: "Kid B", hasPendingInteraction: true, deletedAt: null, archivedAt: null, updatedAt: NOW },
      { id: "thr_c", projectId: "prj_1", title: "Kid C", hasPendingInteraction: false, deletedAt: null, archivedAt: null },
      { id: "thr_x", projectId: "prj_2", title: "Elsewhere", hasPendingInteraction: true, deletedAt: null, archivedAt: null },
    ]);
    fake.override("threads.interactionsList", async (args: { threadId: string }) =>
      args.threadId === "thr_a" ? [question("Ship it?", NOW - MIN), { status: "resolved", payload: { kind: "plugin", title: "old" } }] : args.threadId === "thr_b" ? [{ status: "pending", createdAt: NOW, payload: { kind: "approval", reason: null, subject: { kind: "command", command: "npm publish" } } }] : [],
    );
    const r = await source.read("thr_a", "bb:waiting");
    expect(r).toEqual({
      ok: true,
      value: [
        { threadId: "thr_a", threadTitle: null, own: true, kind: "question", title: "Ship it?", since: NOW - MIN },
        { threadId: "thr_b", threadTitle: "Kid B", own: false, kind: "approval", title: "Run npm publish", since: NOW },
      ],
    });
    // Only threads bb marks as waiting are asked, and never another project's.
    const asked = fake.calls.filter((c) => c.method === "threads.interactions.list").map((c) => (c.args as { threadId: string }).threadId);
    expect(asked.sort()).toEqual(["thr_a", "thr_b"]);
  });

  it("still shows a waiting subthread whose interactions can't be listed", async () => {
    const { fake, source } = setup();
    fake.override("threads.list", async () => [{ id: "thr_b", projectId: "prj_1", title: "Kid B", hasPendingInteraction: true, deletedAt: null, archivedAt: null, updatedAt: NOW - 2 * MIN }]);
    fake.override("threads.interactionsList", async (args: { threadId: string }) => {
      if (args.threadId === "thr_b") throw new Error("bb is restarting");
      return [];
    });
    expect(await source.read("thr_a", "bb:waiting")).toEqual({ ok: true, value: [{ threadId: "thr_b", threadTitle: "Kid B", own: false, kind: "input", title: null, since: NOW - 2 * MIN }] });
  });

  it("still shows this thread waiting when its interactions can't be listed", async () => {
    const { fake, source } = setup();
    fake.override("threads.get", async () => ({ id: "thr_a", projectId: "prj_1", deletedAt: null, hasPendingInteraction: true, updatedAt: NOW - MIN }));
    fake.override("threads.list", async () => []);
    fake.override("threads.interactionsList", async () => {
      throw new Error("bb is restarting");
    });
    expect(await source.read("thr_a", "bb:waiting")).toEqual({ ok: true, value: [{ threadId: "thr_a", threadTitle: null, own: true, kind: "input", title: null, since: NOW - MIN }] });
  });

  it("shares one read of the thread and its subthreads with bb:thread and bb:threads", async () => {
    const { fake, source } = setup();
    fake.override("threads.list", async () => []);
    await Promise.all([source.read("thr_a", "bb:thread"), source.read("thr_a", "bb:threads"), source.read("thr_a", "bb:waiting")]);
    expect(fake.calls.filter((c) => c.method === "threads.get").length).toBe(1);
  });

  it("needs a thread", async () => {
    const { source } = setup();
    expect(await source.read(null, "bb:waiting")).toMatchObject({ ok: false });
    expect(await source.read("thr_missing", "bb:waiting")).toMatchObject({ ok: false });
  });
});

describe("iris_status", () => {
  async function start() {
    const fake = fakeBb();
    fake.threads.set("thr_a", { id: "thr_a", projectId: "prj_1" });
    await plugin(fake.bb);
    const call = async (input: unknown, threadId: string | null = "thr_a") => (await fake.tools.get("iris_status")?.execute(input, { threadId })) as { content: { text: string }[]; isError?: boolean };
    const pinsNow = async () => ((await fake.rpc.get("pins.list")?.({ threadId: "thr_a" })) as { pins: Pin[] }).pins;
    return { fake, call, pinsNow };
  }

  it("pins the status card on the first call and updates it in place after", async () => {
    const { call, pinsNow, fake } = await start();
    const first = await call({ steps: ["Read", "Build", "Test"], current: 1, eta: "30 min", basis: "a guess", note: "Starting" });
    expect(first.isError).toBeUndefined();
    expect(first.content[0].text).toContain("Pinned the status card (id thread-status, 1 of 5 pins): step 1 of 3 (Read), ETA 30 min");
    let pins = await pinsNow();
    expect(pins).toHaveLength(1);
    expect(pins[0]).toMatchObject({ id: STATUS_PIN_ID, title: "Status", by: "agent", status: { eta: "30 min", note: "Starting" } });
    expect(pins[0].source).toContain("<ThreadStatus ");
    const second = await call({ current: "Build", note: "Card draws" });
    expect(second.content[0].text).toContain("Updated the status card");
    pins = await pinsNow();
    expect(pins).toHaveLength(1);
    expect(pins[0].status && states(pins[0].status)).toEqual(["done", "current", "next"]);
    expect(pins[0].status).toMatchObject({ eta: "30 min", basis: "a guess", note: "Card draws" });
    expect(fake.published.filter((p) => p.channel === "iris-pins").length).toBeGreaterThanOrEqual(2);
    const list = (await fake.tools.get("iris_pins")?.execute({}, { threadId: "thr_a" })) as { content: { text: string }[] };
    expect(list.content[0].text).toContain('thread-status: "Status", the status card (iris_status), pinned by the agent');
  });

  it("explains a bad call and changes nothing", async () => {
    const { call, pinsNow } = await start();
    await call({ steps: ["A", "B"], current: 1 });
    const bad = await call({ current: 5 });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain("from 1 to 2");
    expect((await pinsNow())[0].status && states((await pinsNow())[0].status as StatusPart)).toEqual(["current", "next"]);
    expect((await call({ steps: "A" })).isError).toBe(true);
    expect((await call({ nope: 1 })).isError).toBe(true);
    expect((await call({ steps: ["A"] }, null)).content[0].text).toContain("only inside a thread");
  });

  it("unpins with clear", async () => {
    const { call, pinsNow } = await start();
    await call({ steps: ["A"] });
    expect((await call({ clear: true })).content[0].text).toBe("Unpinned the status card.");
    expect(await pinsNow()).toEqual([]);
    expect((await call({ clear: true })).content[0].text).toBe("No status card is pinned here.");
  });

  it("never loses a field when two updates run at once", async () => {
    const { call, pinsNow } = await start();
    await Promise.all([call({ steps: ["A", "B"], current: 2 }), call({ note: "Halfway" }), call({ eta: "5 min" })]);
    const status = (await pinsNow())[0].status;
    expect(status && states(status)).toEqual(["done", "current"]);
    expect(status).toMatchObject({ note: "Halfway", eta: "5 min" });
  });

  it("keeps its id apart from other cards", async () => {
    const { call, fake, pinsNow } = await start();
    const pin = (input: unknown) => fake.tools.get("iris_pin")?.execute(input, { threadId: "thr_a" }) as Promise<{ content: { text: string }[]; isError?: boolean }>;
    // A card titled like it gets its own id, and iris_pin can't take the status card's.
    expect((await pin({ source: `<Card title="Thread status"><Text>x</Text></Card>` })).content[0].text).toContain("(id thread-status-card)");
    const taken = await pin({ source: `<Card><Text>x</Text></Card>`, id: STATUS_PIN_ID });
    expect(taken.isError).toBe(true);
    expect(taken.content[0].text).toContain("iris_status");
    // clear leaves the other card alone.
    expect((await call({ clear: true })).content[0].text).toBe("No status card is pinned here.");
    expect((await pinsNow()).map((p) => p.id)).toEqual(["thread-status-card"]);
  });

  it("refuses a sixth pin like iris_pin does", async () => {
    const { call, fake } = await start();
    for (let k = 0; k < 5; k++) await fake.tools.get("iris_pin")?.execute({ source: `<Card title="C${k}"><Text>x</Text></Card>` }, { threadId: "thr_a" });
    const r = await call({ steps: ["A"] });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("already has 5 pins");
  });
});
