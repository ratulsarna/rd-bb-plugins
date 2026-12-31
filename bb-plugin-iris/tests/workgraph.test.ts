import { describe, expect, it } from "vitest";
import { check } from "../core/check";
import { chainOf, countStates, formatSize, normalizeWork, readSize, readWorkState, sizeOf } from "../core/workgraph";

const states = (tasks: unknown) => Object.fromEntries(normalizeWork(tasks).tasks.map((t) => [t.id, t.state]));

describe("WorkGraph", () => {
  it("works out ready and blocked from the dependencies, not from the input", () => {
    const m = normalizeWork([
      { id: "a", title: "A", state: "done" },
      { id: "b", title: "B", state: "blocked", after: ["a"] },
      { id: "c", title: "C", state: "ready", after: ["b"] },
      { id: "d", title: "D", state: "running", after: ["b"] },
      { id: "e", title: "E", state: "blocked", after: ["a"], note: "Waiting for legal" },
      { id: "f", title: "F", state: "blocked" },
      { id: "g", title: "G", after: ["a"] },
    ]);
    expect(Object.fromEntries(m.tasks.map((t) => [t.id, t.state]))).toEqual({ a: "done", b: "ready", c: "blocked", d: "running", e: "blocked", f: "blocked", g: "ready" });
    expect(m.byId.get("c")!.waits).toEqual(["B"]);
    expect(m.problems).toEqual(['showing "C" as blocked: it is marked ready but waits on B']);
    expect(countStates(m.tasks)).toEqual({ done: 1, ready: 2, blocked: 3, running: 1, failed: 0 });
  });

  it("reads the shapes task lists come in", () => {
    expect(states({ tasks: [{ key: "A-1", name: "One", status: "In Progress" }, { key: "A-2", name: "Two", depends_on: "A-1" }] })).toEqual({ "A-1": "running", "A-2": "blocked" });
    expect(states({ build: { after: [] }, test: ["build"] })).toEqual({ build: "ready", test: "blocked" });
    expect(states('[{"title":"One","done":true},{"title":"Two","after":["one"]}]')).toEqual({ One: "done", Two: "ready" });
    expect(states([{ id: 1, blocks: [2] }, { id: 2 }])).toEqual({ 1: "ready", 2: "blocked" });
    expect(states([{ id: 7, state: "done" }, { id: 8, after: ["#7"] }])).toEqual({ 7: "done", 8: "ready" });
    expect(readWorkState("cancelled")).toEqual({ state: "done", word: "Skipped" });
    expect(normalizeWork("nonsense").problems[0]).toMatch(/tasks is a list/);
  });

  it("names circles and unknown ids", () => {
    const m = normalizeWork([{ id: "a", title: "Alpha", after: ["c"] }, { id: "b", title: "Beta", after: ["a"] }, { id: "c", title: "Gamma", after: ["b"] }, { id: "d", title: "Delta", after: ["nope", "d"] }]);
    expect(m.problems.join("\n")).toMatch(/circle.*(Alpha → Beta → Gamma → Alpha|Beta → Gamma → Alpha → Beta|Gamma → Alpha → Beta → Gamma)/);
    expect(m.problems).toContain('"Delta" waits on "nope", which isn\'t in tasks');
    expect(m.problems).toContain('"Delta" waits on itself');
    expect(m.tasks.every((t) => t.state === "blocked")).toBe(true);
    expect(check('<WorkGraph tasks={[{ id: "a", after: ["b"] }]} />').ok).toBe(false);
  });

  it("finds the longest chain left and its total", () => {
    const m = normalizeWork([
      { id: "a", state: "done", estimate: "5d" },
      { id: "b", estimate: "2h", after: ["a"] },
      { id: "c", estimate: "1d", after: ["b"] },
      { id: "d", estimate: "30m", after: ["b"] },
      { id: "e", after: ["c", "d"] },
      { id: "f", estimate: 9 },
    ]);
    expect(m.chain).toEqual(["b", "c", "e"]);
    expect(formatSize(m.chainSize!, m.unit)).toBe("1 d 2 h");
    expect(m.chainUnsized).toBe(1);
    const plain = normalizeWork([{ id: "a" }, { id: "b", after: ["a"] }, { id: "c" }]);
    expect(plain.chain).toEqual(["a", "b"]);
    expect(plain.chainSize).toBeNull();
  });

  it("reads estimates, and never adds hours to points", () => {
    expect(readSize("1h 30m", "h")).toEqual({ size: 90, unit: "time" });
    expect(readSize(3, "points")).toEqual({ size: 3, unit: "points" });
    expect(readSize("5+ days", "h")).toEqual(readSize("5 days", "h"));
    expect(readSize("soon", "h")).toBeNull();
    expect(formatSize(1, "points")).toBe("1 point");
    const m = normalizeWork([{ id: "a", estimate: "2h" }, { id: "b", estimate: "1h", after: ["a"] }, { id: "c", estimate: "5 pts", after: ["b"] }]);
    expect(m.problems[0]).toMatch(/estimates mix/);
    expect(m.chainSize).toBe(180);
  });

  it("counts a range as its upper end, and says so", () => {
    const said = (v: string, unit = "h") => {
      const m = normalizeWork([{ id: "a", estimate: v }], unit);
      return sizeOf(m.tasks[0], m.unit);
    };
    expect(["2-3 days", "1-2h", "1h-90m", "2 to 3 days", "1\u20132 weeks", "~2-3", "3-5 pts"].map((v) => said(v))).toEqual(["up to 3 d", "up to 2 h", "up to 1 h 30 min", "up to 3 d", "up to 10 d", "up to 3 h", "up to 5 points"]);
    expect(["1,5h", "1h30", "1h 30m", "2 days"].map((v) => said(v))).toEqual(["1 h 30 min", "1 h 30 min", "1 h 30 min", "2 d"]);
    const m = normalizeWork([{ id: "a", estimate: "1-2h" }, { id: "b", estimate: "1h", after: ["a"] }]);
    expect([m.chainSize, m.chainUpTo]).toEqual([180, true]);
    expect(normalizeWork([{ id: "a", estimate: "2h" }]).chainUpTo).toBe(false);
  });

  it("leaves an estimate it can't read unknown, and names it", () => {
    for (const v of ["3-2 days", "2h or 5 pts", "2026-11-06", "1/2 day"]) {
      const m = normalizeWork([{ id: "a", title: "A", estimate: v }]);
      expect([v, m.tasks[0].size]).toEqual([v, null]);
      expect(m.problems).toEqual([`showing "A" without an estimate: "${v}" is not one size like 2h, 3 days or 5 points`]);
    }
    const t0 = performance.now();
    readSize(`${"1".repeat(5000)}!${"1 ".repeat(5000)}`, "h");
    expect(performance.now() - t0).toBeLessThan(100);
  });

  it("lights a task's whole chain", () => {
    const m = normalizeWork([{ id: "a" }, { id: "b", after: ["a"] }, { id: "c", after: ["b"] }, { id: "x", after: ["a"] }]);
    expect([...chainOf(m.byId, "b")].sort()).toEqual(["a", "b", "c"]);
  });

  it("handles a thousand tasks in a row quickly", () => {
    const tasks = Array.from({ length: 2000 }, (_, k) => ({ id: `t${k}`, after: k ? [`t${k - 1}`] : [], estimate: 1 }));
    const t0 = performance.now();
    const m = normalizeWork(tasks);
    expect(m.chain.length).toBe(2000);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});
