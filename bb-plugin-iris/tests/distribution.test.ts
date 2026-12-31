import { describe, expect, it } from "vitest";
import { check } from "../core/check";
import { bins, changeWords, changes, distribution, domain, niceTicks, pickForm, quantile, stackPoints } from "../core/distribution";

const range = (n: number, f: (k: number) => number = (k) => k + 1) => Array.from({ length: n }, (_, k) => f(k));
const errors = (src: string) => check(src).issues.filter((i) => i.severity === "error").map((i) => i.message).join("\n");

describe("statistics", () => {
  it("takes quantiles between neighbors", () => {
    const pts = [1, 2, 3, 4].map((v) => ({ v }));
    expect(quantile(pts, 0.5)).toBe(2.5);
    expect(quantile(pts, 0.25)).toBe(1.75);
    expect(quantile([{ v: 7 }], 0.9)).toBe(7);
  });
  it("gives a p90 only when there are values enough for one", () => {
    expect(distribution({ values: range(9) }).series[0].q.p90).toBeUndefined();
    expect(distribution({ values: range(11) }).series[0].q.p90).toBe(10);
    expect(distribution({ values: range(101) }).series[0].q.p99).toBe(100);
  });
  it("marks values far outside the middle half as outliers", () => {
    const [s] = distribution({ values: [...range(20), 100] }).series;
    expect(s.outliers.map((o) => o.v)).toEqual([100]);
    expect(s.whiskers).toEqual([1, 20]);
    expect(distribution({ values: [1, 1, 1, 50] }).series[0].outliers).toEqual([]);
  });
});

describe("shapes", () => {
  it("reads named series, lists, rows and labeled values", () => {
    expect(distribution({ series: { Before: [1, 2], After: ["3", 4] } }).series.map((s) => [s.label, s.points.map((p) => p.v)])).toEqual([["Before", [1, 2]], ["After", [3, 4]]]);
    expect(distribution({ series: [{ name: "A", samples: [2, 1] }] }).series[0].points).toEqual([{ v: 1 }, { v: 2 }]);
    expect(distribution({ series: [{ route: "/a", ms: 3 }, { route: "/b", ms: 5 }, { route: "/a", ms: 1 }], value: "ms", by: "route" }).series.map((s) => [s.label, s.count])).toEqual([["/a", 2], ["/b", 1]]);
    expect(distribution({ series: [{ route: "/a", ms: 3 }], by: "route" }).series[0].q.median).toBe(3);
    expect(distribution({ values: [{ value: 4, label: "cold start" }] }).series[0].points).toEqual([{ v: 4, label: "cold start" }]);
  });
  it("reads hyperfine's export in milliseconds", () => {
    const m = distribution({ series: { results: [{ command: "build", mean: 0.4, times: [0.41, 0.39] }] } });
    expect(m.format).toBe("ms");
    expect(m.series[0]).toMatchObject({ label: "build", count: 2 });
    expect(m.series[0].q.median).toBeCloseTo(400);
  });
  it("reads quantiles alone, and checks their order", () => {
    const m = distribution({ series: [{ label: "A", p25: 1, p50: 2, p75: 3, p90: 9, count: 400 }] });
    expect(m.series[0]).toMatchObject({ count: 400, q: { p25: 1, median: 2, p75: 3, p90: 9 }, whiskers: [1, 9], points: [] });
    expect(pickForm(m.series, "histogram")).toBe("box");
    expect(distribution({ series: [{ label: "A", median: 5, p90: 2 }] }).problems).toEqual(["A: p90 is below median"]);
  });
  it("says what it can't read", () => {
    expect(distribution({ series: [{ label: "A" }] }).problems[0]).toContain("needs values, or quantiles");
    expect(distribution({ values: [1, "x"] }).problems[0]).toBe("Values: 1 of 2 values isn't a number");
    expect(distribution({ series: [{ a: 1 }], value: "ms" }).problems[0]).toContain('no field "ms"');
    expect(errors(`<Distribution series={"nope"} />`)).toContain("series takes");
    expect(distribution({})).toEqual({ series: [], problems: [] });
  });
});

describe("form", () => {
  const of = (...counts: number[]) => distribution({ series: Object.fromEntries(counts.map((n, k) => [`s${k}`, range(n)])) }).series;
  it("shows every point when there are few, a histogram for more, boxes for many series", () => {
    expect(pickForm(of(12, 40))).toBe("strip");
    expect(pickForm(of(12, 41))).toBe("histogram");
    expect(pickForm(of(50, 50, 50, 50, 50))).toBe("box");
    expect(pickForm(of(12), "box")).toBe("box");
  });
});

describe("scale and bins", () => {
  it("counts every value in exactly one bin", () => {
    for (const values of [range(100), range(500, (k) => Math.sin(k) * 3.7), range(60, (k) => k / 7), range(50, () => 3), [0, 0, 0, 1], range(300, (k) => (k % 5) * 0.1)]) {
      const { series } = distribution({ values });
      const list = bins(series, domain(series), 40);
      expect(list.reduce((n, b) => n + b.counts[0], 0)).toBe(values.length);
      expect(list.length).toBeLessThanOrEqual(45);
    }
  });
  it("keeps whole numbers in bins of whole width", () => {
    const { series } = distribution({ values: range(60, (k) => k % 6) });
    const list = bins(series, domain(series), 40);
    expect(list.map((b) => [b.lo, b.hi])).toEqual([[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6]]);
    expect(list.every((b) => b.counts[0] === 10)).toBe(true);
  });
  it("stops the scale short of extreme values and says so", () => {
    const { series } = distribution({ values: [...range(100), 5000] });
    expect(domain(series)).toEqual({ lo: 1, hi: 100, above: true, below: false });
    expect(domain(distribution({ values: [...range(100), 150] }).series)).toMatchObject({ hi: 150, above: false });
    expect(domain(distribution({ values: [5, 5] }).series)).toMatchObject({ lo: 4.5, hi: 5.5 });
  });
  it("picks round ticks", () => {
    expect(niceTicks(0, 100, 4)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(96, 471, 4)).toEqual([100, 200, 300, 400]);
    expect(niceTicks(3, 3, 4)).toEqual([3]);
  });
  it("stacks points that would overlap", () => {
    expect(stackPoints([0, 20, 21, 22], 9, 5)).toEqual([0, 0, 1, -1]);
  });
});

describe("change in words", () => {
  it("compares later series with the first", () => {
    const { series } = distribution({ series: { a: range(21, () => 200), b: range(21, () => 120) } });
    const c = changes(series, "down");
    expect(c.map((x) => [x.stat, x.verdict, changeWords(x)])).toEqual([["Median", "better", "40% lower"], ["p90", "better", "40% lower"]]);
    expect(changes(series, "up")[0].verdict).toBe("worse");
    expect(changes(series)[0].verdict).toBeNull();
  });
  it("words small, large and undefined changes plainly", () => {
    const w = (from: number, to: number) => changeWords({ from, to, ratio: from ? (to - from) / Math.abs(from) : null });
    expect(w(100, 100)).toBe("the same");
    expect(w(100, 100.2)).toBe("about the same");
    expect(w(100, 104.2)).toBe("4.2% higher");
    expect(w(100, 250)).toBe("2.5 times as high");
    expect(w(0, 5)).toBe("higher");
    expect(w(-4, 5)).toBe("higher");
  });
});

it("reads a hundred thousand values quickly", () => {
  const values = range(100_000, (k) => (k * 7919) % 10_007);
  const t = performance.now();
  const { series } = distribution({ values });
  bins(series, domain(series), 40);
  expect(performance.now() - t).toBeLessThan(1500);
});
