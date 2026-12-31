import { describe, expect, it } from "vitest";
import { createBbSource } from "../bb-source";
import { normalizeGraph, readRef, standing } from "../core/gitgraph";
import { type GraphCheckout, composeGraph } from "../core/project";
import { createProjectSource } from "../project-source";
import { fakeBb } from "./server-fake";

const c = (sha: string, parents: string[], refs: string[] = [], extra = {}) => ({ sha, parents, subject: sha, refs, ...extra });

const HISTORY = [c("f2", ["f1"], ["HEAD -> feature"]), c("m3", ["m2", "x1"], ["main"]), c("f1", ["m2"]), c("x1", ["m1"]), c("m2", ["m1"], ["tag: v1"]), c("m1", [])];

describe("GitGraph", () => {
  it("counts ahead and behind and names what is not merged", () => {
    const g = normalizeGraph([...HISTORY.slice(0, 3), c("x1", ["m1"], ["fix"]), ...HISTORY.slice(4)]);
    expect(g.problems).toEqual([]);
    expect(g.base).toBe("main");
    expect(g.branches.map((b) => [b.name, b.ahead, b.behind, b.merged, b.current])).toEqual([["main", null, null, false, false], ["feature", 2, 2, false, true], ["fix", 0, 2, true, false]]);
    expect(standing(g.branches[1])).toBe("2 ahead, 2 behind");
  });

  it("keeps the base in the first lane and joins lines where history does", () => {
    const g = normalizeGraph(HISTORY);
    const lane = Object.fromEntries(g.rows.map((r) => [r.commit.sha, r.commit.lane]));
    expect(lane.m1).toBe(0);
    expect(lane.m2).toBe(0);
    expect(lane.m3).toBe(0);
    expect(lane.f1).toBe(lane.f2);
    expect(lane.f1).not.toBe(lane.x1);
    expect(g.rows[1].curves).toEqual([{ kind: "out", lane: lane.x1, dashed: false }]);
    expect(g.rows.find((r) => r.commit.sha === "m2")!.curves).toEqual([{ kind: "in", lane: lane.f1, dashed: false }]);
    // Every line that leaves a row at its bottom is met at the top of the next one.
    for (let k = 0; k < g.rows.length - 1; k++) {
      const out = new Set([...g.rows[k].lines.filter((l) => l.to === "bottom").map((l) => l.lane), ...g.rows[k].curves.filter((v) => v.kind === "out").map((v) => v.lane)]);
      const into = new Set([...g.rows[k + 1].lines.filter((l) => l.from === "top").map((l) => l.lane), ...g.rows[k + 1].curves.filter((v) => v.kind === "in").map((v) => v.lane)]);
      expect(into).toEqual(out);
    }
  });

  it("does not move lanes when new commits arrive", () => {
    const before = normalizeGraph(HISTORY);
    const after = normalizeGraph([c("f3", ["f2"], ["HEAD -> feature"]), c("n1", ["m3"], ["another"]), c("m4", ["m3"], ["main"]), ...HISTORY.map((x) => ({ ...x, refs: x.refs.filter((r) => r.startsWith("tag")) }))]);
    const was = new Map(before.rows.map((r) => [r.commit.sha, r.commit.lane]));
    for (const r of after.rows) if (was.has(r.commit.sha)) expect([r.commit.sha, r.commit.lane]).toEqual([r.commit.sha, was.get(r.commit.sha)]);
  });

  it("reads the one git log format, and names it for any other", () => {
    const g = normalizeGraph("aaaa111\tbbbb222\tAda\t2026-11-06T10:00:00Z\tHEAD -> main, origin/main, tag: v2\tFix\tthe tab\nbbbb222\t\tLin\t1762300000\t\tStart\n");
    expect(g.rows.map((r) => r.commit)).toMatchObject([{ sha: "aaaa111", parents: ["bbbb222"], author: "Ada", subject: "Fix the tab", refs: [{ kind: "branch", name: "main", current: true }, { kind: "tag", name: "v2" }] }, { parents: [], at: 1762300000000 }]);
    expect(normalizeGraph("a1b2c3d Fix the cart\n").problems[0]).toContain("%H%x09%P");
    expect(normalizeGraph([{ sha: "a1" }, { sha: "b2" }]).problems[0]).toMatch(/no parents/);
    expect(readRef("HEAD -> feature/x")).toEqual({ kind: "branch", name: "feature/x", current: true });
    expect(readRef("origin/HEAD -> origin/main")).toBeNull();
  });

  it("sorts children above parents, matches short parents and survives a loop", () => {
    const g = normalizeGraph([c("1111111aaaa", []), { ...c("2222222bbbb", ["1111111"], ["main"]), at: 5 }]);
    expect(g.rows.map((r) => r.commit.sha)).toEqual(["2222222bbbb", "1111111aaaa"]);
    const loop = normalizeGraph([c("a1", ["b1"]), c("b1", ["a1"]), c("c1", [])]);
    expect(loop.rows.map((r) => r.commit.sha)).toEqual(["c1"]);
    expect(loop.problems.join()).toMatch(/own ancestors/);
  });

  it("says a new branch has no commits of its own, and merged only when a merge is known", () => {
    const g = normalizeGraph([c("m3", ["m2", "x1"], ["main", "fresh"]), c("x1", ["m1"], ["fix"]), c("m2", ["m1"], ["older"]), c("m1", [])]);
    expect(g.branches.map((b) => [b.name, b.merged, b.empty, standing(b)])).toEqual([
      ["main", false, false, null],
      ["fix", true, false, "merged, 2 behind"],
      ["fresh", false, true, "no commits of its own"],
      ["older", false, true, "no commits of its own, 2 behind"],
    ]);
    const told = normalizeGraph({ base: "main", commits: [c("m1", [], ["main", "a", "b"])], branches: [{ name: "a", ahead: 0, merged: true }, { name: "b", ahead: 0 }] });
    expect(told.branches.slice(1).map((b) => [b.name, b.merged])).toEqual([["a", true], ["b", false]]);
  });

  it("says so when every commit is in a circle", () => {
    const g = normalizeGraph([c("a1", ["b1"]), c("b1", ["a1"])]);
    expect(g.rows).toEqual([]);
    expect(g.problems.join()).toMatch(/own ancestors/);
  });

  it("draws a thousand commits over many branches quickly", () => {
    const rows = Array.from({ length: 1000 }, (_, k) => c(`s${k}`, k < 960 ? [`s${k + (k < 40 ? 40 : 1)}`] : k < 999 ? [`s${k + 1}`] : [], k < 40 ? [k ? `b${k}` : "main"] : []));
    const t0 = performance.now();
    const g = normalizeGraph(rows);
    expect(g.rows).toHaveLength(1000);
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});

const checkout = (branch: string, over: Partial<GraphCheckout>): GraphCheckout => ({ branch, current: false, head: null, fork: "base1", ahead: 0, behind: 0, commits: [], ...over });

describe("bb:graph", () => {
  it("puts branches on the base in the order they left it, and says what lies between", () => {
    const g = composeGraph(
      "main",
      [
        checkout("new", { current: true, fork: "p1", ahead: 2, behind: 1, commits: [{ sha: "n1", subject: "One", author: "A", at: 1 }, { sha: "n2", subject: "Two", author: "A", at: 2 }] }),
        checkout("old", { fork: "p9", ahead: 1, behind: 6, commits: [{ sha: "o1", subject: "Old", author: "B", at: 0.5 }] }),
        checkout("done", { fork: "p1", behind: 1 }),
      ],
      { names: ["main", "new", "old", "done", "asleep"], more: false },
    );
    expect(g.commits.find((x) => x.sha === "p1")).toMatchObject({ parents: ["p9"], skipped: 4, above: 1, refs: ["done"] });
    expect(g.commits.find((x) => x.sha === "n2")).toMatchObject({ parents: ["n1"], refs: ["HEAD -> new"] });
    expect(g.undrawn).toEqual(["main", "asleep"]);
    const m = normalizeGraph(g);
    expect(m.rows.map((r) => r.commit.sha)).toEqual(["n2", "n1", "p1", "o1", "p9"]);
    expect(m.rows.filter((r) => r.commit.sha.startsWith("p")).every((r) => r.commit.lane === 0)).toBe(true);
    expect(m.branches.map((b) => [b.name, b.ahead, b.behind, b.merged, b.empty])).toEqual([["new", 2, 1, false, false], ["old", 1, 6, false, false], ["done", 0, 1, false, true]]);
  });

  it("reads every checkout of the project in one status call, this thread's first", async () => {
    const fake = fakeBb();
    fake.threads.set("thr_a", { id: "thr_a", projectId: "prj_1", environment: { id: "env_1", path: "/ws", hostId: "h" } });
    const env = (id: string, over = {}) => ({ id, status: "ready", lifecycle: { phase: "active" }, isGitRepo: true, updatedAt: 1, ...over });
    fake.override("environments.list", async () => [env("env_2"), env("env_1"), env("env_3", { isGitRepo: false })]);
    const ws = (branch: string, commits: unknown[], behindCount: number) => ({
      outcome: "available",
      workspace: { workingTree: { fileCount: 0, files: [], hasUncommittedChanges: false }, checkout: { kind: "branch", branchName: branch, headSha: "h" }, branch: { currentBranch: branch, defaultBranch: "main" }, mergeBase: { fileCount: 0, files: [], mergeBaseBranch: "origin/main", baseRef: "fork", aheadCount: commits.length, behindCount, commits } },
    });
    fake.override("plugins.callRpc", async (args: { method: string }) => {
      if (args.method === "status") return { env_1: ws("feature", [{ sha: "abc1234", shortSha: "abc", subject: "Fix", authorName: "Ada", authoredAt: 1762300000 }], 0), env_2: ws("main", [], 0) };
      return { branches: ["main", "feature", "stale"], branchesTruncated: false };
    });
    const source = createBbSource(fake.bb, createProjectSource(fake.bb));
    const r = (await source.read("thr_a", "bb:graph")) as { ok: true; value: { commits: { sha: string; at: number | null }[]; branch: string; base: string; undrawn: string[] } };
    expect(r.ok).toBe(true);
    expect(r.value).toMatchObject({ branch: "feature", base: "main", undrawn: ["stale"] });
    expect(r.value.commits.find((x) => x.sha === "abc1234")!.at).toBe(1762300000000);
    const status = fake.calls.filter((x) => x.method === "plugins.callRpc" && (x.args as { method: string }).method === "status");
    expect(status.map((s) => (s.args as { input: { keys: string[] } }).input.keys)).toEqual([["env_1", "env_2"]]);
    const g = normalizeGraph(r.value);
    expect(g.branches.map((b) => b.name)).toEqual(["main", "feature"]);
  });

  it("says why when the thread has no checkout", async () => {
    const fake = fakeBb();
    fake.threads.set("thr_a", { id: "thr_a", projectId: "prj_1" });
    const source = createBbSource(fake.bb, createProjectSource(fake.bb));
    expect(await source.read("thr_a", "bb:graph")).toEqual({ ok: false, error: "This thread has no environment" });
  });
});
