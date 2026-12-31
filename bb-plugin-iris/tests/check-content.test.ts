import { describe, expect, it } from "vitest";
import { check } from "../core/check";
import { CATALOG } from "../core/catalog";
import { CONTENT_CHECKS, isNotice } from "../core/content-checks";
import type { LoadResult } from "../core/program";

const pending = () => new Promise<LoadResult>(() => undefined);
const issues = (source: string) => check(source, { load: pending }).issues;
const errorsOf = (source: string) => issues(source).filter((i) => i.severity === "error").map((i) => i.message);

// Each component's data checked as its view reads it: one card whose data the view can't use.
const BAD: Record<string, [string, string]> = {
  Sheet: ["<Sheet rows={42} />", "rows takes a list of lists"],
  Flamegraph: ['<Flamegraph profile={"{not json"} />', "doesn't parse"],
  SchemaDiff: ['<SchemaDiff before={[{name: "a", columns: []}]} />', "needs both before and after"],
  ErDiagram: ['<ErDiagram tables={[{name: "posts", columns: [{name: "id"}]}]} relations={[{from: "posts.id"}]} />', "each relation needs from and to"],
  QueryPlan: ["<QueryPlan plan={42} />", "EXPLAIN"],
  HttpExchange: ["<HttpExchange request={42} />", "request takes"],
  Waterfall: ['<Waterfall har={"not har"} />', "isn't HAR JSON"],
  EvalReport: ['<EvalReport runs={[{case: "a", score: 1}]} baseline={"nope"} />', "baseline isn't"],
  AgentTrace: ["<AgentTrace spans={42} />", "spans should be"],
  Bisect: ['<Bisect commits={["aaaaaaa one", "bbbbbbb two"]} current="ccccccc" />', "isn't in the commits"],
  BlastRadius: ['<BlastRadius changed={["a.ts"]} imports={42} />', "imports should be"],
  TestHistory: ["<TestHistory runs={[[], []]} />", "found no tests"],
  DecisionLog: ['<DecisionLog items={[{topic: "x"}]} />', "no row has a decision"],
  ThemePreview: ['<ThemePreview vars={{sparkle: "#fff"}} />', "isn't a theme token"],
  ContextMeter: ['<ContextMeter thread={{title: "x"}} />', "needs load"],
  CompareGrid: ["<CompareGrid pairs={[{}]} />", "has neither a ref nor a cand"],
  VideoPlayer: ['<VideoPlayer src="a.mp4" chapters={[{title: "Intro"}]} />', "has no readable at"],
  AudioPlayer: ['<AudioPlayer src="a.mp3" transcript={[{at: 1}]} />', "has no text"],
  VideoCompare: ['<VideoCompare videos={["a.mp4", "b.mp4"]} notes={[{text: "x"}]} />', "has no readable at"],
};

describe("data checks", () => {
  for (const [name, [source, expected]] of Object.entries(BAD)) {
    it(`${name}: reports data its view can't use`, () => {
      expect(CONTENT_CHECKS[name], name).toBeTypeOf("function");
      expect(errorsOf(source).join("\n")).toContain(expected);
    });
  }

  it("reads a SchemaDiff's migration from between its tags", () => {
    expect(errorsOf("<SchemaDiff>\n-- nothing here\n</SchemaDiff>").join("\n")).toContain("found no SQL statements");
    expect(errorsOf("<SchemaDiff>\nALTER TABLE users ADD COLUMN age int;\n</SchemaDiff>")).toEqual([]);
  });

  it("leaves data that is still loading alone", () => {
    for (const src of ['<Sheet rows={load("a.csv")} />', '<AgentTrace spans={load("t.json")} />', '<TestHistory runs={[load("a.json"), load("b.json")]} />', '<ContextMeter thread={load("bb:thread")} />']) expect(errorsOf(src), src).toEqual([]);
  });

  it("leaves optional data that wasn't given alone", () => {
    for (const src of ['<CompareGrid folders={{ref: "a", cand: "b"}} />', '<VideoPlayer src="a.mp4" />', '<AudioPlayer src="a.mp3" />', '<VideoCompare videos={["a.mp4", "b.mp4"]} />']) expect(errorsOf(src), src).toEqual([]);
  });

  it("reports a view showing only part of the data as a warning, never an error", () => {
    expect(isNotice("showing the last 30 of 41 runs")).toBe(true);
    expect(isNotice("shows the first 2000 of 2400 rows")).toBe(true);
    expect(isNotice("found no tests in the runs")).toBe(false);
    const runs = Array.from({ length: 35 }, (_, k) => [{ name: "t", status: k % 2 ? "passed" : "failed" }]);
    const report = check(`<TestHistory runs={${JSON.stringify(runs)}} />`);
    expect(report.ok).toBe(true);
    expect(report.issues.map((i) => `${i.severity}: ${i.message}`)).toContainEqual(expect.stringContaining("warning: <TestHistory> showing the last 30 of 35 runs"));
  });

  it(`passes every catalog example (${CATALOG.length}) with no errors`, () => {
    for (const c of CATALOG) expect(errorsOf(c.example), c.name).toEqual([]);
  });
});
