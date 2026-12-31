import { describe, expect, it } from "vitest";
import { check, loadRequests } from "../core/check";
import type { LoadResult } from "../core/program";

const pending = () => new Promise<LoadResult>(() => undefined);
const errors = (source: string) => check(source, { load: pending }).issues.filter((i) => i.severity === "error").map((i) => i.message);
const warnings = (source: string) => check(source, { load: pending }).issues.filter((i) => i.severity === "warning").map((i) => i.message);

describe("required props on components with content between their tags", () => {
  it("still needs a Diff's path when the patch is between the tags", () => {
    expect(errors("<Diff>\n@@ -1 +1 @@\n-a\n+b\n</Diff>")).toContainEqual(expect.stringContaining("<Diff> needs path"));
    expect(errors('<Diff path="a.ts">\n@@ -1 +1 @@\n-a\n+b\n</Diff>')).toEqual([]);
  });
  it("still needs an Empty's title when it has markdown children", () => {
    expect(errors("<Empty>Nothing here</Empty>")).toContainEqual(expect.stringContaining("<Empty> needs title"));
  });
  it("still needs a DocReview's bind; its document can be the children", () => {
    expect(errors("<DocReview>\n## Spec\nText\n</DocReview>")).toContainEqual(expect.stringContaining("<DocReview> needs bind"));
    expect(errors('<state review={{}} />\n<DocReview bind="review">\n## Spec\nText\n</DocReview>')).toEqual([]);
  });
});

describe("evaluated props", () => {
  it("warns when an expression gives a value an enum doesn't take", () => {
    const w = warnings('<let kind={"pie" + "s"} />\n<Chart type={kind} data={[{x: 1, y: 2}]} />');
    expect(w).toContainEqual(expect.stringContaining('<Chart type> came out as "pies"'));
  });
  it("accepts tone aliases and words that come out right", () => {
    expect(warnings('<let ok={true} />\n<Badge tone={ok ? "success" : "danger"}>Build</Badge>').filter((m) => m.includes("came out"))).toEqual([]);
  });
  it("warns when a number prop comes out as words", () => {
    expect(warnings('<let n={"lots"} />\n<Metric label="Users" value={1} delta={n} />')).toContainEqual(expect.stringContaining("isn't a number"));
  });
});

describe("table columns", () => {
  it("runs a column's render on the first row and reports what breaks", () => {
    const e = errors('<Table rows={[{name: "a", n: 1}]} columns={["name", {key: "n", render: (v, row) => row.missing.deep}]} />');
    expect(e).toContainEqual(expect.stringContaining('column "n" render fails on the first row'));
  });
  it("checks the tags a render returns", () => {
    const e = errors('<Table rows={[{name: "a"}]} columns={[{key: "name", render: (v) => <Nope>{v}</Nope>}]} />');
    expect(e).toContainEqual(expect.stringContaining("<Nope> is not an Iris component"));
  });
  it("warns about a tone that comes out as an unknown word", () => {
    const w = warnings('<Table rows={[{s: "x"}]} columns={[{key: "s", tone: (v) => "purple"}]} />');
    expect(w).toContainEqual(expect.stringContaining('tone came out as "purple"'));
  });
  it("leaves working columns alone", () => {
    expect(errors('<Table rows={[{name: "a", n: 1}]} columns={["name", {key: "n", tone: (v) => v > 0 ? "good" : "bad", render: (v) => <Badge>{v}</Badge>}]} />')).toEqual([]);
  });
});

describe("hints inside rendered values", () => {
  it("reaches components drawn from a map", () => {
    const w = warnings("<Card title=\"x\">{[1].map((k) => <Row><Text>a</Text><Text>b</Text><Text>c</Text><Text>d</Text><Text>e</Text></Row>)}</Card>");
    expect(w).toContainEqual(expect.stringContaining("<Row> puts 5 items side by side"));
  });
});

describe("inputs moved to their ends", () => {
  const whenOf = (source: string) => check(source, { load: pending }).issues.filter((i) => i.severity === "error").map((i) => i.when ?? "");
  it("tries every variant a Variants picker can show", () => {
    const src = '<state pick="a" />\n<let shown={pick == "b" ? null : {n: 1}} />\n<Variants bind="pick">\n<Variant value="a" label="A"><Text>a</Text></Variant>\n<Variant value="b" label="B"><Text>b</Text></Variant>\n</Variants>\n<Text>{shown.n}</Text>';
    expect(whenOf(src)).toContainEqual('pick = "b"');
  });
  it("tries a Rank in its given and reversed order", () => {
    const src = '<state order={["a", "b"]} />\n<Rank bind="order" options={["a", "b"]} />\n<Text>{order[0] == "b" ? order.nope.x : "ok"}</Text>';
    expect(whenOf(src)).toContainEqual('order = ["b","a"]');
  });
  it("tries a ColorInput, a DateInput's ends, an empty MarkUp and DocReview, and a Table selection", () => {
    expect(whenOf('<state c="#E0A03A" />\n<ColorInput bind="c" />\n<Text>{c == "#000000" ? c.x.y : ""}</Text>')).toContainEqual('c = "#000000"');
    expect(whenOf('<state d="2026-11-12" />\n<DateInput bind="d" min="2026-01-01" />\n<Text>{d == "2026-01-01" ? d.x.y : ""}</Text>')).toContainEqual('d = "2026-01-01"');
    expect(whenOf('<state marks={[{x: 1}]} />\n<MarkUp bind="marks" src="a.png" />\n<Text>{marks[0].x}</Text>')).toContainEqual("marks = []");
    expect(whenOf('<state r={{a: {n: 1}}} />\n<DocReview bind="r">text</DocReview>\n<Text>{r.a.n}</Text>')).toContainEqual("r = {}");
    expect(whenOf('<state sel={{name: "x"}} />\n<Table bind="sel" rows={[{name: "a"}]} />\n<Text>{sel.name}</Text>')).toContainEqual("sel = null");
  });
});

describe("load collection", () => {
  it("finds every source in one light pass, inputs moved included", () => {
    const src = '<state tab="a" />\n<let a={load("a.json")} />\n<Segmented bind="tab" options={["a", "b"]} />\n{tab == "b" ? <Logs text={load("b.log", {raw: true})} /> : null}\n<LiveLog file="c.log" />';
    expect(loadRequests(src).sort()).toEqual(expect.arrayContaining(["a.json", "raw:b.log"]));
  });
  it("finds nothing in a block that doesn't compile", () => {
    expect(loadRequests("<Card")).toEqual([]);
  });
});
