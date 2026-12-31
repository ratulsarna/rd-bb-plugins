// The interpreter's output caps and step charges, the stdlib's edge cases, and the faster
// parser, CSV, lcov and format paths keeping their exact output.
import { describe, expect, it } from "vitest";
import { CardRuntime, compile } from "../core/program";
import { parse, parseExpression } from "../core/parse";
import { delimited } from "../core/data";
import { normalizeCoverage } from "../core/reports";
import { SVG_HEAD, svgSize } from "../core/files";
import { formatValue } from "../core/format";
import { MAX_LIST, MAX_STRING, STEP_BUDGET } from "../core/evaluate";

function runtime(decl = "", budget?: number) {
  const rt = new CardRuntime(compile(decl), budget ? { budget } : {});
  rt.interp.steps = 0;
  return rt;
}
function run(expr: string, decl = "") {
  const rt = runtime(decl);
  return rt.interp.eval(parseExpression(expr), rt.globals);
}

describe("string output caps", () => {
  it("refuses a repeat, pad or replaceAll that would pass 1 MB, before building it", () => {
    expect(() => run("'ab'.repeat(1000000)")).toThrow(/over 1,048,576 characters/);
    expect(() => run("'x'.padStart(2000000)")).toThrow(/padStart\(\) would make text/);
    expect(() => run("'x'.padEnd(2000000, 'y')")).toThrow(/padEnd\(\) would make text/);
    expect(() => run("'a'.repeat(1000).replaceAll('a', 'b'.repeat(2000))")).toThrow(/replaceAll\(\) would make text/);
  });

  it("counts $` and $' patterns, which paste in the whole string per match", () => {
    expect(() => run("'a'.repeat(5000).replaceAll('a', '$`')")).toThrow(/replaceAll/);
    expect(run("'a-b'.replaceAll('-', '[$&]')")).toBe("a[-]b");
  });

  it("caps text a replacer function builds while it runs", () => {
    expect(() => run("'a'.repeat(2000).replaceAll('a', () => 'z'.repeat(1000))")).toThrow(/replaceAll/);
    expect(run("'a1a'.replaceAll('a', (m) => m.toUpperCase())")).toBe("A1A");
  });

  it("leaves ordinary calls alone", () => {
    expect(run("'ab'.repeat(3)")).toBe("ababab");
    expect(run("'7'.padStart(3, '0')")).toBe("007");
    expect(run("'a.b.c'.replaceAll('.', '/')")).toBe("a/b/c");
    expect(run("'a.b.c'.replace('.', '/')")).toBe("a/b.c");
    expect(run("'a'.concat('b', 1)")).toBe("ab1");
    expect(run("'x'.repeat(" + MAX_STRING + ").length")).toBe(MAX_STRING);
  });
});

describe("list output caps", () => {
  it("refuses a concat or flat over 100k items", () => {
    expect(() => run("range(10000).concat(range(10000), range(10000), range(10000), range(10000), range(10000), range(10000), range(10000), range(10000), range(10000), range(10000))")).toThrow(
      /concat\(\) would make a list of 110,000 items/,
    );
    expect(() => run("[range(10000), range(10000), range(10000), range(10000), range(10000), range(10000), range(10000), range(10000), range(10000), range(10000), range(10000)].flat()")).toThrow(/flat\(\)/);
    expect(() => run("range(200).flatMap(() => range(1000))")).toThrow(/flatMap\(\)/);
  });

  it("refuses a spread that grows a list past the cap", () => {
    expect(() => run("((a) => [...a, ...a, ...a, ...a, ...a, ...a, ...a, ...a, ...a, ...a, ...a])(range(10000))")).toThrow(/over 100,000 items/);
  });

  it("charges flat on shared nested lists by the work, so doubling runs out of budget", () => {
    // Each level holds the one below twice: 2^30 leaves if flattened naively.
    const deep = "((f) => f(f, 30))((self, n) => n == 0 ? [] : ((x) => [x, x])(self(self, n - 1)))";
    expect(() => run(`${deep}.flat(100)`)).toThrow(/too much work/);
    expect(() => run(`${deep}.join('')`)).toThrow(/too much work/);
  });

  it("caps the text join builds", () => {
    expect(() => run("range(5000).map(() => 'x'.repeat(500)).join('')")).toThrow(/join\(\) would make text/);
    expect(run("[1, [2, [3, null]], 'a'].join('-')")).toBe("1-2,3,-a");
    expect(run("[1, 2].join()")).toBe("1,2");
    expect(run("[1, 2].join(null)")).toBe("1null2");
  });

  it("keeps ordinary concat, flat and flatMap working", () => {
    expect(run("[1].concat([2, 3], 4)")).toEqual([1, 2, 3, 4]);
    expect(run("[[1, [2]], [3]].flat()")).toEqual([1, [2], 3]);
    expect(run("[[1, [2]], [3]].flat(2)")).toEqual([1, 2, 3]);
    expect(run("[1, 2].flatMap((x, i) => [x, i])")).toEqual([1, 0, 2, 1]);
    expect(MAX_LIST).toBe(100_000);
  });
});

describe("step budget on native loops", () => {
  it("charges a default sort by its size, so repeated big sorts stop", () => {
    expect(() => run("range(200).map(() => range(10000).sort())")).toThrow(/too much work/);
    const rt = runtime();
    rt.interp.eval(parseExpression("range(5000).sort()"), rt.globals);
    expect(rt.interp.steps).toBeGreaterThan(500);
    expect(rt.interp.steps).toBeLessThan(STEP_BUDGET);
  });

  it("charges sortBy, groupBy, countBy and median", () => {
    expect(() => run("range(300).map(() => sortBy(range(10000), (x) => -x))")).toThrow(/too much work/);
    expect(() => run("range(300).map(() => median(range(10000)))")).toThrow(/too much work/);
    const rt = runtime();
    rt.interp.eval(parseExpression("groupBy(range(6400), (x) => x % 3)"), rt.globals);
    expect(rt.interp.steps).toBeGreaterThan(6400);
  });

  it("still sorts 20,000 rows in one evaluation", () => {
    const rows = Array.from({ length: 20_000 }, (_, k) => ({ name: `row ${(k * 7919) % 20_000}` }));
    const rt = runtime(`<let rows={[]} />`);
    const sortBy = rt.globals.vars.get("sortBy") as (xs: unknown, by: unknown) => { name: string }[];
    expect(sortBy(rows, "name")[0].name).toBe("row 0");
    rt.interp.steps = 0;
    const sort = rt.interp.eval(parseExpression("(xs) => xs.sort()"), rt.globals);
    expect((rt.interp.call(sort, [rows.map((r) => r.name)]) as string[])[1]).toBe("row 1");
  });
});

describe("stdlib", () => {
  it("groupBy and countBy take keys that name Object.prototype members", () => {
    const rows = "[{ k: 'toString' }, { k: 'constructor' }, { k: '__proto__' }, { k: 'toString' }, { k: 'hasOwnProperty' }]";
    const counts = run(`countBy(${rows}, 'k')`) as Record<string, number>;
    expect(Object.entries(counts)).toEqual([["toString", 2], ["constructor", 1], ["__proto__", 1], ["hasOwnProperty", 1]]);
    expect(JSON.stringify(counts)).toBe('{"toString":2,"constructor":1,"__proto__":1,"hasOwnProperty":1}');
    const groups = run(`groupBy(${rows}, 'k')`) as Record<string, unknown[]>;
    expect(Object.keys(groups)).toEqual(["toString", "constructor", "__proto__", "hasOwnProperty"]);
    expect(groups.toString).toHaveLength(2);
    // Iris reads them like any other object.
    expect(run(`groupBy(${rows}, 'k').toString.length`)).toBe(2);
    expect(() => run(`groupBy(${rows}, 'k').constructor`)).toThrow(/can't be read/);
    expect(() => run(`groupBy(${rows}, 'k')['__proto__']`)).toThrow(/can't be read/);
    expect(run(`keys(groupBy(${rows}, 'k')).length`)).toBe(4);
    expect(run(`entries(countBy(${rows}, 'k'))[0]`)).toEqual(["toString", 2]);
    expect(run(`len(groupBy(${rows}, 'k'))`)).toBe(4);
    expect(run(`str(countBy(['a'], (x) => x))`)).toBe('{"a":1}');
    expect(run(`[countBy(['a'], (x) => x)].join()`)).toBe("[object Object]");
    expect(formatValue(run(`countBy(['a'], (x) => x)`), "number")).toBe("[object Object]");
  });

  it("min and max read 200,000 numbers without a spread", () => {
    const rt = runtime();
    const xs = Array.from({ length: 200_000 }, (_, k) => (k * 7919) % 200_000);
    const min = rt.globals.vars.get("min") as (...a: unknown[]) => number;
    const max = rt.globals.vars.get("max") as (...a: unknown[]) => number;
    expect(min(xs)).toBe(0);
    expect(max(xs)).toBe(199_999);
    expect(run("min(3, '1', 2)")).toBe(1);
    expect(run("max([])")).toBe(-Infinity);
    expect(run("min()")).toBe(Infinity);
    expect(() => run("max(1, 'x')")).toThrow(/max\(\) needs a number/);
  });

  it("sum, avg and median read each item once", () => {
    expect(run("sum([{ v: 1 }, { v: '2' }, { v: 'x' }], 'v')")).toBe(3);
    expect(run("avg([1, 2, 3, 4])")).toBe(2.5);
    expect(run("median([5, 1, 'x', 3])")).toBe(3);
    expect(run("median([4, 1, 3, 2], (x) => x * 10)")).toBe(25);
    expect(run("avg([])")).toBe(0);
  });

  it("sortBy reads each key once and keeps ties in order, both ways", () => {
    const rt = runtime(`<state calls={0} />`);
    const rows = Array.from({ length: 500 }, (_, k) => ({ g: k % 5, i: k }));
    const sortBy = rt.globals.vars.get("sortBy") as (xs: unknown, by: unknown, dir?: unknown) => { g: number; i: number }[];
    const counter = rt.interp.eval(parseExpression("(x) => { calls += 1; return x.g }"), rt.globals);
    const asc = sortBy(rows, counter);
    expect(rt.getState("calls")).toBe(500);
    expect(asc.map((r) => r.g)).toEqual([...rows].map((r) => r.g).sort((a, b) => a - b));
    for (let k = 1; k < asc.length; k++) if (asc[k].g === asc[k - 1].g) expect(asc[k].i).toBeGreaterThan(asc[k - 1].i);
    const desc = sortBy(rows, "g", "desc");
    expect(desc[0].g).toBe(4);
    for (let k = 1; k < desc.length; k++) if (desc[k].g === desc[k - 1].g) expect(desc[k].i).toBeGreaterThan(desc[k - 1].i);
    expect(run("sortBy(['item 10', 'item 9', 'Item 1'], (x) => x)")).toEqual(["Item 1", "item 9", "item 10"]);
  });
});

describe("parser", () => {
  it("keeps <Markdown> raw, so code and braces in it still parse", () => {
    for (const src of ["<Markdown>Use `a<b` and {braces}</Markdown>", "<Markdown>```js\nconst a = { a: 1 };\n```</Markdown>", "<markdown>{x}</markdown>"]) {
      const { nodes, error } = parse(src);
      expect(error, src).toBeNull();
      expect((nodes[0] as { children: { kind: string }[] }).children.map((c) => c.kind)).toEqual(["text"]);
    }
  });

  it("reads a raw component's content verbatim in any case of its tag", () => {
    for (const src of ["<pre>a < b {c}</pre>", "<terminal>$ ls <dir></terminal>", "<CODEBLOCK>x {y}</CODEBLOCK>"]) {
      const { nodes, error } = parse(src);
      expect(error, src).toBeNull();
      expect((nodes[0] as { children: { kind: string }[] }).children.map((c) => c.kind), src).toEqual(["text"]);
    }
  });

  it("keeps raw components raw", () => {
    const { nodes } = parse("<Code lang=\"ts\">const a = {b: 1} < 2</Code>");
    expect((nodes[0] as { children: { kind: string; value: string }[] }).children).toEqual([expect.objectContaining({ kind: "text", value: "const a = {b: 1} < 2" })]);
    const math = parse("<Math>{x}^2</Math>").nodes[0] as { children: { kind: string }[] };
    expect(math.children.map((c) => c.kind)).toEqual(["text"]);
  });

  it("reads numbers, names, strings and templates the same after the speedups", () => {
    const lit = (src: string) => (parseExpression(src) as { v: unknown }).v;
    expect([lit("1_000"), lit(".5"), lit("2e3"), lit("1.5e-2"), lit("0")]).toEqual([1000, 0.5, 2000, 0.015, 0]);
    expect(lit("'a\\n\\u0041\\'b'")).toBe("a\nA'b");
    const tpl = parseExpression("`x${1}y\\t${2}z`") as { quasis: string[] };
    expect(tpl.quasis).toEqual(["x", "y\t", "z"]);
    expect(run("1 + 2 * 3 ** 2 - 4 / 2 >= 17 && 'a' ?? 'b'")).toBe("a");
    expect(run("$x_1 => $x_1 + 1")).toBeTruthy();
    expect(parse("<Card title=\"a\" data-x:y=\"1\"><my-tag.x>t</my-tag.x></Card>").error).toBeNull();
  });

  it("reports streaming input cut short as incomplete, with a fresh error from parseExpression", () => {
    for (const src of ["<Card>", "<Text>{1 +", "<Card title=\"x", "<Metric value={12", "<Text>`a${"]) expect(parse(src).incomplete).toBe(true);
    let a: unknown;
    let b: unknown;
    try {
      parseExpression("(1 + ");
    } catch (e) {
      a = e;
    }
    try {
      parseExpression("[1, ");
    } catch (e) {
      b = e;
    }
    expect(a).toBeInstanceOf(Error);
    expect((a as Error).message).toBe("");
    expect(a).not.toBe(b);
  });
});

describe("CSV", () => {
  it("reads quotes, escaped quotes, CRLF, empty fields and a missing last newline", () => {
    const csv = 'id, name ,note\r\n1,"Smith, Jo","said ""hi"""\r\n2,,\r\n\r\n3,x,"multi\nline"';
    expect(delimited(csv, ",")).toEqual([
      { id: 1, name: "Smith, Jo", note: 'said "hi"' },
      { id: 2, name: null, note: null },
      { id: 3, name: "x", note: "multi\nline" },
    ]);
  });

  it("matches the old quirks: a quote mid-field, an unclosed quote, TSV, a __proto__ header", () => {
    expect(delimited('a,b\nx"y,z"w,2', ",")).toEqual([{ a: "xy,zw", b: 2 }]);
    expect(delimited('a,b\n1,"open\n2,3', ",")).toEqual([{ a: 1, b: "open\n2,3" }]);
    expect(delimited("a\tb\n1\ttrue\n", "\t")).toEqual([{ a: 1, b: true }]);
    const rows = delimited("__proto__,b\n1,2", ",");
    expect(Object.getPrototypeOf(rows[0])).toBe(Object.prototype);
    expect(Object.keys(rows[0])).toEqual(["__proto__", "b"]);
    expect(delimited("", ",")).toEqual([]);
  });
});

describe("lcov", () => {
  it("reads records with DA, FN and BRDA lines, CRLF and stray whitespace", () => {
    const text = ["TN:", "SF:/r/core/a.ts", "FN:1,f", "FNDA:1,f", "FNF:2", "FNH:1", "DA:1,1", "DA:2,0", "BRDA:1,0,0,1", "BRF:4", "BRH:3", "LF:10", "LH:8", "end_of_record", "SF:/r/b.ts\r", "LF:0\r", "LH:0\r", "  end_of_record  \r", ""].join("\n");
    const rows = normalizeCoverage(text);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ lines: 80, branches: 75, functions: 50 });
    expect(rows[0].file).toMatch(/a\.ts$/);
    expect(rows[1]).toMatchObject({ lines: 100, branches: undefined, functions: undefined });
    expect(normalizeCoverage("LF:10\nend_of_record\n")).toEqual([]);
  });
});

describe("SVG size", () => {
  it("reads only the first 8 KB", () => {
    expect(SVG_HEAD).toBe(8192);
    const pad = `<!--${"x".repeat(9000)}-->`;
    expect(svgSize(`${pad}<svg width="10" height="20">`)).toBeNull();
    expect(svgSize(`<svg width="10" height="20">${"<g/>".repeat(100_000)}</svg>`)).toEqual({ width: 10, height: 20 });
  });
});

describe("format", () => {
  it("gives the same text from its cached formatters", () => {
    expect([formatValue(29, "usd"), formatValue(3549.6, "usd"), formatValue(1234, "eur"), formatValue(1_250_000, "compact"), formatValue(1234.567, "number"), formatValue(1234.5, "integer")]).toEqual([
      "$29",
      "$3,549.60",
      "€1,234",
      "1.3M",
      "1,235",
      "1,235",
    ]);
    expect([formatValue(0.4567, "percent"), formatValue(0.0456, "percent"), formatValue(0.9996, "percent")]).toEqual(["46%", "4.6%", "99.96%"]);
    expect(formatValue(1.5, { style: "number", decimals: 3 })).toBe("1.500");
    expect(formatValue(12, { style: "currency", currency: "NOPE" })).toBe("12 NOPE");
    expect(formatValue("2026-03-05", "date")).toBe("Mar 5, 2026");
    expect(formatValue(1e20, "date")).toBe("Invalid Date");
  });
});

describe("text caps outside string methods", () => {
  it("caps + and template strings", () => {
    expect(() => run("range(30).reduce((t) => t + t, 'x'.repeat(1000))")).toThrow(/over 1,048,576 characters/);
    expect(() => run("range(30).reduce((t) => `${t}${t}`, 'x'.repeat(1000))")).toThrow(/over 1,048,576 characters/);
    expect(run("'a' + 1 + `b${2}c`")).toBe("a1b2c");
  });

  it("caps the text of a list or object shared many times inside itself", () => {
    expect(() => run("`${range(25).reduce((a) => [a, a], [1])}`")).toThrow(/over 1,048,576 characters/);
    expect(() => run("'' + range(25).reduce((o) => ({ a: o, b: o }), { x: 1 })")).toThrow(/over 1,048,576 characters/);
    expect(() => run("'x'.concat(range(25).reduce((a) => [a, a], [1]))")).toThrow(/over 1,048,576 characters|too much work/);
    expect(() => run("({ [range(20).reduce((a) => [a, a], ['x'])]: 1 })")).toThrow(/over 1,048,576 characters|too much work/);
    expect(() => run("'x'.padStart(10, range(20).reduce((a) => [a, a], ['x']))")).toThrow(/over 1,048,576 characters|too much work/);
    expect(() => run("'x'.split(range(20).reduce((a) => [a, a], ['x']))")).toThrow(/over 1,048,576 characters|too much work/);
    expect(() => run("['a', 'b'].join(range(20).reduce((a) => [a, a], ['x']))")).toThrow(/over 1,048,576 characters|too much work/);
    expect(() => run("'x'.replace('x', () => range(20).reduce((a) => [a, a], ['x']))")).toThrow(/over 1,048,576 characters|too much work/);
    expect(() => run("(range(22).reduce((a) => [a, a], ['x'])) + 1")).toThrow(/over 1,048,576 characters/);
    expect(() => {
      const rt = new CardRuntime(compile("<state obj={{}} />"), {});
      rt.interp.steps = 0;
      rt.interp.eval(parseExpression("((u) => { obj[u] = 1; })(range(22).reduce((a) => [a, a], ['x']))"), rt.globals);
    }).toThrow(/over 1,048,576 characters|too much work/);
    let nullErr = "";
    try {
      run("null[range(20).reduce((a) => [a, a], ['x'])]");
    } catch (e) {
      nullErr = e instanceof Error ? e.message : String(e);
    }
    expect(nullErr.length).toBeLessThan(200);
    expect(run("'a'.localeCompare('b', range(20).reduce((a) => [a, a], ['x']))")).toBe(-1);
    const t0 = performance.now();
    expect(Number.isNaN(run("+(range(22).reduce((a) => [a, a], ['x']))"))).toBe(true);
    expect(Number.isNaN(run("-(range(22).reduce((a) => [a, a], ['x']))"))).toBe(true);
    expect(run("'a'.repeat(range(22).reduce((a) => [a, a], ['x']))")).toBe("");
    expect(performance.now() - t0).toBeLessThan(100);
    expect(run("`${[1, [2, 3]]} ${({ a: 1 }).a}`")).toBe("1, 2, 3 1");
  });

  it("compares a groupBy result with == without throwing", () => {
    expect(run("countBy([1, 2], (x) => 'k') == 1")).toBe(false);
  });

  it("sorts 50,000 rows well inside the step budget", () => {
    const rt = runtime();
    const sort = rt.interp.eval(parseExpression("(xs) => xs.sort()"), rt.globals);
    const rows = Array.from({ length: 50_000 }, (_, k) => `row ${k}`);
    rt.interp.steps = 0;
    expect((rt.interp.call(sort, [rows]) as string[])[1]).toBe("row 1");
    expect(rt.interp.steps).toBeLessThan(STEP_BUDGET / 4);
  });
});
