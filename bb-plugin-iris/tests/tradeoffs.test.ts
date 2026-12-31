import { describe, expect, it } from "vitest";
import { check } from "../core/check";
import { columnsFor, normalizeTradeoffs } from "../core/tradeoffs";

const errors = (src: string) => check(src).issues.filter((i) => i.severity === "error").map((i) => i.message).join("\n");

describe("tradeoffs", () => {
  it("reads the facets by their common names", () => {
    const m = normalizeTradeoffs([
      { title: "A", pros: ["fast", "small"], cons: "new", complexity: "low", reversible: true, bestFor: "now", recommended: true },
      { name: "B", why: "- one\n- two", rollback: "hard", value: "b" },
    ]);
    expect(m.problems).toEqual([]);
    expect(m.options[0]).toMatchObject({ name: "A", value: "A", recommended: true, facets: { why: ["fast", "small"], risks: ["new"], effort: ["low"], undo: ["Easy to undo"], when: ["now"] } });
    expect(m.options[1]).toMatchObject({ value: "b", recommended: false, facets: { why: ["one", "two"], risks: [], undo: ["hard"] } });
    expect(m.facets).toEqual(["why", "risks", "effort", "undo", "when"]);
  });
  it("shows only the facets someone answered", () => {
    expect(normalizeTradeoffs({ A: { why: "x" }, B: { risks: "y" } }).facets).toEqual(["why", "risks"]);
  });
  it("takes the recommended one by name", () => {
    const m = normalizeTradeoffs([{ name: "A", recommended: true }, { name: "B" }], "b");
    expect(m.options.map((o) => o.recommended)).toEqual([false, true]);
    expect(normalizeTradeoffs(["A", "B"], "C").problems).toEqual(['recommend="C" names no option']);
  });
  it("says what would mislead", () => {
    expect(normalizeTradeoffs([{ name: "A", recommended: true }, { name: "B", recommended: true }]).problems[0]).toContain("recommend one");
    expect(normalizeTradeoffs(["A"]).problems[0]).toContain("nothing to compare");
    expect(normalizeTradeoffs(["A", "B", "C", "D", "E", "F"]).problems[0]).toContain("Proposals");
    expect(normalizeTradeoffs(["A", "A"]).problems[0]).toContain('answer "A"');
    expect(errors(`<Tradeoffs options={[{why: "x"}, {name: "B"}]} />`)).toContain("option 1 has no name");
  });
  it("lays options out in even rows", () => {
    expect([2, 3, 4, 5].map((n) => columnsFor(n, 712))).toEqual([2, 3, 2, 3]);
    expect([2, 3, 4, 5].map((n) => columnsFor(n, 350))).toEqual([1, 1, 1, 1]);
    expect(columnsFor(5, 1200)).toBe(5);
  });
  it("binds only to a declared state", () => {
    expect(errors(`<Tradeoffs bind="x" options={["A", "B"]} />`)).toContain("no <state x");
    expect(errors(`<state x="" />\n<Tradeoffs bind="x" options={["A", "B"]} />`)).toBe("");
  });
});
