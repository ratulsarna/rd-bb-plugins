import { describe, expect, it } from "vitest";
import { check } from "../core/check";
import { barHeights, rateLabel, readMs, readResult, runHistory, streakLine } from "../core/runhistory";

const one = (v: unknown, limit?: number) => runHistory(v, limit).jobs[0];

describe("results and times", () => {
  it("reads results, and never takes an unknown word for a pass", () => {
    for (const w of ["success", "Passed", true, "ok", "SUCCEEDED"]) expect(readResult(w), String(w)).toBe("passed");
    for (const w of ["failure", "timed_out", "startup_failure", false, "error"]) expect(readResult(w), String(w)).toBe("failed");
    for (const w of ["cancelled", "canceled", "aborted"]) expect(readResult(w)).toBe("canceled");
    for (const w of ["in_progress", "queued", "waiting"]) expect(readResult(w)).toBe("running");
    expect(readResult("neutral")).toBe("skipped");
    expect(readResult("purple")).toBe("unknown");
    expect(runHistory([{ result: "purple" }]).problems[0]).toContain('"purple" isn\'t a result');
    expect(runHistory([{ at: "2026-11-04" }]).problems[0]).toContain("1 run has no result");
  });
  it("reads durations", () => {
    expect(readMs(1500)).toBe(1500);
    expect(readMs("4m 12s")).toBe(252_000);
    expect(readMs("1.5 h")).toBe(5_400_000);
    expect(readMs("01:04:12")).toBe(3_852_000);
    expect(readMs("a while")).toBeUndefined();
  });
});

describe("shapes", () => {
  it("reads gh run list, newest first, one job per workflow", () => {
    const gh = [
      { databaseId: 3, number: 12, workflowName: "CI", displayTitle: "Bump cache", status: "in_progress", conclusion: "", headSha: "c".repeat(40), headBranch: "main", startedAt: "2026-11-04T10:00:00Z", updatedAt: "2026-11-04T10:01:00Z", url: "https://example.com/3" },
      { databaseId: 2, number: 11, workflowName: "CI", displayTitle: "Move sessions", status: "completed", conclusion: "failure", headSha: "b".repeat(40), startedAt: "2026-11-03T10:00:00Z", updatedAt: "2026-11-03T10:04:00Z", url: "https://example.com/2" },
      { databaseId: 9, number: 4, workflowName: "Docs", status: "completed", conclusion: "success", startedAt: "2026-11-03T09:00:00Z", updatedAt: "2026-11-03T09:01:00Z" },
      { databaseId: 1, number: 10, workflowName: "CI", displayTitle: "Add search", status: "completed", conclusion: "success", headSha: "a".repeat(40), startedAt: "2026-11-02T10:00:00Z", updatedAt: "2026-11-02T10:03:00Z" },
    ];
    const { jobs, problems } = runHistory(gh);
    expect(problems).toEqual([]);
    expect(jobs.map((j) => j.name)).toEqual(["CI", "Docs"]);
    expect(jobs[0].runs.map((r) => [r.label, r.result, r.ms])).toEqual([["#10", "passed", 180_000], ["#11", "failed", 240_000], ["#12", "running", undefined]]);
    expect(jobs[0]).toMatchObject({ state: "failed", streak: 1, broke: 1, lastGood: 0, rate: 0.5 });
    expect(jobs[0].runs[1]).toMatchObject({ commit: "bbbbbbb", note: "Move sessions", url: "https://example.com/2" });
  });
  it("reads JSON Lines, leaving out a last line still being written", () => {
    const m = runHistory('{"result":"passed","ms":10}\n{"exitCode":1}\n{"exit');
    expect(m.problems).toEqual([]);
    expect(m.jobs[0].runs.map((r) => r.result)).toEqual(["passed", "failed"]);
    expect(runHistory('{"result":"passed"}\nnope\n{"result":"passed"}').problems).toEqual(["1 line isn't JSON"]);
  });
  it("reads maps, nested jobs, bare results and strings of results", () => {
    expect(runHistory({ Backup: ["passed", "failed"], Sync: [{ ok: true }] }).jobs.map((j) => [j.name, j.runs.length])).toEqual([["Backup", 2], ["Sync", 1]]);
    expect(runHistory({ jobs: [{ name: "A", runs: [true] }, { name: "B", runs: [false] }] }).jobs.map((j) => j.name)).toEqual(["B", "A"]);
    expect(one("PPFP").runs.map((r) => r.result)).toEqual(["passed", "passed", "failed", "passed"]);
    expect(runHistory([]).jobs).toEqual([]);
    expect(runHistory(undefined)).toEqual({ jobs: [], problems: [] });
    expect(runHistory("hello there").problems).toHaveLength(1);
  });
  it("sorts dated runs, and keeps undated ones in the order given", () => {
    expect(one([{ at: "2026-11-04", result: "failed" }, { at: "2026-11-02", result: "passed" }]).runs.map((r) => r.result)).toEqual(["passed", "failed"]);
    expect(one([{ at: "2026-11-04", result: "failed" }, { result: "passed" }]).runs.map((r) => r.result)).toEqual(["failed", "passed"]);
  });
});

describe("streaks and breaks", () => {
  it("finds where a failing job broke, past canceled runs", () => {
    const j = one(["passed", "failed", "passed", "canceled", "failed", "skipped", "failed"]);
    expect(j).toMatchObject({ state: "failed", streak: 2, open: false, broke: 4, lastGood: 2, fixed: null });
    expect(streakLine(j)).toBe("Failing, 2 in a row");
    expect(rateLabel(j)).toBe("40% passed");
  });
  it("tells when a passing job last broke and was fixed", () => {
    expect(one(["passed", "failed", "failed", "passed", "passed"])).toMatchObject({ state: "passed", streak: 2, broke: 1, fixed: 3, lastGood: 0 });
  });
  it("says a streak may be longer than what is known", () => {
    expect(streakLine(one(["failed", "failed"]))).toBe("Failing, all 2 runs");
    expect(one(["failed", "failed"])).toMatchObject({ open: true, broke: null });
    expect(streakLine(one(["running"]))).toBe("No finished run");
    expect(one(["running"]).rate).toBeNull();
  });
  it("counts the streak over every run and the rate over those kept", () => {
    const j = one([...Array(60).fill("passed"), ...Array(40).fill("failed")], 30);
    expect(j).toMatchObject({ hidden: 70, streak: 40, broke: null, open: false, rate: 0 });
  });
  it("never rounds a failure away", () => {
    expect(rateLabel(one([...Array(299).fill("passed"), "failed"].slice(-100), 100))).toBe("99% passed");
    expect(rateLabel(runHistory([...Array(1).fill("failed"), ...Array(99).fill("passed")], 100).jobs[0])).toBe("99% passed");
  });
  it("scales bars to the longest run", () => {
    expect(barHeights(one([{ result: "passed", ms: 50 }, { result: "passed", ms: 100 }, { result: "passed" }]).runs)).toEqual([0.5, 1, null]);
  });
  it("reads five thousand runs quickly", () => {
    const rows = Array.from({ length: 5000 }, (_, k) => ({ result: k % 7 ? "passed" : "failed", at: 1_700_000_000_000 + k * 60_000, ms: k }));
    const t = performance.now();
    expect(one(rows).hidden).toBe(4970);
    expect(performance.now() - t).toBeLessThan(500);
  });
});

it("checks its data in a card", () => {
  const errors = check(`<RunHistory runs={[{result: "green-ish"}]} />`).issues.filter((i) => i.severity === "error");
  expect(errors[0].message).toContain("isn't a result");
});

it("names only the words that are not results", () => {
  expect(runHistory("PPFS").problems).toEqual([]);
  expect(runHistory(["passed", "purple"]).problems.join()).toMatch(/^"purple" isn't a result/);
});

it("doesn't take GitHub's completed for a pass", () => {
  const m = runHistory([{ number: 1, status: "completed" }, { number: 2, status: "completed" }]);
  expect(JSON.stringify(m)).not.toContain(':"passed"');
  expect(JSON.stringify(runHistory([{ number: 1, status: "completed", conclusion: "failure" }]))).toContain('"failed"');
});
