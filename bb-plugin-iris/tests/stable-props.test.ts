import { describe, expect, it } from "vitest";
import { stable, stableProps } from "../core/stable";
import { compile } from "../core/program";
import { mint } from "../core/evaluate";

describe("stable", () => {
  it("keeps the old reference for equal data", () => {
    const a = [{ x: 1, y: "a", z: [1, 2] }, null];
    const b = [{ x: 1, y: "a", z: [1, 2] }, null];
    expect(stable(a, b)).toBe(a);
  });
  it("takes the new value when anything differs", () => {
    expect(stable([1, 2], [1, 3])).toEqual([1, 3]);
    expect(stable({ a: 1 }, { a: 1, b: 2 })).toEqual({ a: 1, b: 2 });
    expect(stable({ a: 1, b: undefined }, { a: 1, c: undefined })).toEqual({ a: 1, c: undefined });
    expect(stable([1], { 0: 1 })).toEqual({ 0: 1 });
    const n = [Number.NaN];
    expect(stable(n, [Number.NaN])).toBe(n);
  });
  it("never matches interpreter values by content", () => {
    const f1 = mint({ $iris: "fn", params: [], body: { t: "lit", v: 1, start: 0, end: 1 }, scope: null } as never);
    const f2 = mint({ $iris: "fn", params: [], body: { t: "lit", v: 1, start: 0, end: 1 }, scope: null } as never);
    const prev = [f1];
    const next = [f2];
    expect(stable(prev, next)).toBe(next);
    expect(stable(prev, [f1])).toBe(prev);
  });
  it("gives up past its budget and takes the new value", () => {
    const a = Array.from({ length: 100 }, (_, i) => ({ i }));
    const b = Array.from({ length: 100 }, (_, i) => ({ i }));
    expect(stable(a, b, 50)).toBe(b);
    expect(stable(a, b, 500)).toBe(a);
  });
  it("only compares plain objects and arrays by content", () => {
    const d1 = new Date(0);
    expect(stable(d1, new Date(0))).not.toBe(d1);
  });
});

describe("stableProps", () => {
  it("keeps each unchanged prop's reference across two evaluations of a card", () => {
    const p = compile(`<Table rows={[{ a: 1 }, { a: 2 }]} columns={["a"]} title="T" />`);
    const node = p.nodes.find((n) => n.kind === "element")!;
    if (node.kind !== "element") throw new Error();
    const evalProps = () => Object.fromEntries(node.attrs.map((a) => [a.name, a.value && (a.value as { t: string }).t === "arr" ? JSON.parse(JSON.stringify([{ a: 1 }, { a: 2 }])) : a.name]));
    const first = evalProps();
    const second = stableProps(first, evalProps());
    expect(second.rows).toBe(first.rows);
  });
  it("returns next untouched without a previous render", () => {
    const next = { rows: [1] };
    expect(stableProps(null, next)).toBe(next);
  });
});
