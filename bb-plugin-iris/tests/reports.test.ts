import { describe, expect, it } from "vitest";
import { normalizeBench, normalizeCoverage, normalizeFindings, normalizeTests } from "../core/reports";
import { delimited, parseDataFile } from "../core/data";
import { mainInstructions, ASK_INSTRUCTIONS, CODE_WORK_INSTRUCTIONS, DETAILED, NAME_ONLY, REPORT_COMPONENTS, SEARCH_ONLY, TAUGHT, detailLine, docsFor, docsSearch, fullInstructions, indexSections, referenceSections, reportInstructions, searchComponents, SECTION_LIMIT } from "../core/prompt";
import { CATALOG, GROUPS } from "../core/catalog";

describe("reports", () => {
  it("reads a vitest JSON report", () => {
    const t = normalizeTests({
      testResults: [{ name: "/repo/core/parse.test.ts", assertionResults: [{ fullName: "parses", status: "passed" }, { fullName: "breaks", status: "failed", failureMessages: ["expected 1 to be 2"], location: { line: 9 } }] }],
    });
    expect(t.map((x) => x.status)).toEqual(["passed", "failed"]);
    expect(t[1].file).toBe("core/parse.test.ts");
    expect(t[1].line).toBe(9);
  });
  it("reads JUnit XML", () => {
    const t = normalizeTests(`<testsuite><testcase name="a" classname="S" time="0.5"/><testcase name="b"><failure message="boom">trace</failure></testcase><testcase name="c"><skipped/></testcase></testsuite>`);
    expect(t.map((x) => x.status)).toEqual(["passed", "failed", "skipped"]);
    expect(t[1].message).toBe("boom");
    expect(t[0].duration).toBe(500);
  });
  it("reads eslint JSON and tsc text", () => {
    expect(normalizeFindings([{ filePath: "/r/src/a.ts", messages: [{ severity: 2, message: "no", line: 3, ruleId: "x" }] }])[0]).toMatchObject({ severity: "high", line: 3, rule: "x" });
    expect(normalizeFindings("src/a.ts(4,2): error TS2322: Type 'x' is not assignable.")[0]).toMatchObject({ file: "src/a.ts", line: 4, rule: "TS2322" });
  });
  it("reads SARIF", () => {
    const f = normalizeFindings({ runs: [{ results: [{ level: "error", message: { text: "bad" }, ruleId: "r1", locations: [{ physicalLocation: { artifactLocation: { uri: "a.ts" }, region: { startLine: 7 } } }] }] }] });
    expect(f[0]).toMatchObject({ severity: "high", file: "a.ts", line: 7 });
  });
  it("reads lcov", () => {
    const c = normalizeCoverage("SF:/r/core/a.ts\nLF:10\nLH:8\nend_of_record\n");
    expect(c[0]).toMatchObject({ file: "core/a.ts", lines: 80 });
  });
  it("reads hyperfine", () => {
    const b = normalizeBench({ results: [{ command: "old", mean: 0.2 }, { command: "new", mean: 0.1 }] });
    expect(b[1]).toMatchObject({ name: "new", before: 200, after: 100 });
  });
});

describe("data files", () => {
  it("parses CSV with quotes and numbers", () => {
    expect(delimited('name,ms\n"a, b",12\nc,3.5\n', ",")).toEqual([{ name: "a, b", ms: 12 }, { name: "c", ms: 3.5 }]);
  });
  it("parses JSONL and leaves logs as text", () => {
    expect(parseDataFile("x.jsonl", '{"a":1}\n{"a":2}\n')).toEqual({ ok: true, value: [{ a: 1 }, { a: 2 }] });
    expect(parseDataFile("build.log", "hello")).toEqual({ ok: true, value: "hello" });
  });
});

describe("prompt", () => {
  it("keeps every section under bb's 4,096-character cap", () => {
    expect(mainInstructions("eager").length).toBeLessThanOrEqual(SECTION_LIMIT);
    expect(mainInstructions("balanced").length).toBeLessThanOrEqual(SECTION_LIMIT);
    expect(CODE_WORK_INSTRUCTIONS.length).toBeLessThanOrEqual(SECTION_LIMIT);
    expect(ASK_INSTRUCTIONS.length).toBeLessThanOrEqual(SECTION_LIMIT);
    expect(reportInstructions().length).toBeLessThanOrEqual(SECTION_LIMIT);
    for (const s of referenceSections()) expect(s.text.length, s.tool).toBeLessThanOrEqual(SECTION_LIMIT);
    for (const s of indexSections()) expect(s.text.length, s.part).toBeLessThanOrEqual(SECTION_LIMIT);
  });
  it("documents every component", () => {
    const all = referenceSections().map((s) => s.text).join("\n");
    for (const c of CATALOG) expect(all, c.name).toContain(`<${c.name}>`);
  });
  it("indexes every component cards use, with its required props, and leaves the rest to search", () => {
    const all = indexSections().map((s) => s.text).join("\n");
    for (const c of CATALOG) {
      if (SEARCH_ONLY.has(c.name)) {
        expect(all, c.name).not.toMatch(new RegExp(`\\b${c.name}\\b`));
        continue;
      }
      if (TAUGHT.has(c.name)) {
        // Taught by use in the code-work section, so not listed twice.
        expect(CODE_WORK_INSTRUCTIONS, c.name).toMatch(new RegExp(`<${c.name} |[:;] ${c.name}, `));
        expect(all, c.name).not.toMatch(new RegExp(` ${c.name}[( \\n]`));
        continue;
      }
      if (c.name in DETAILED) expect(all, c.name).toContain(`- ${c.name}: `);
      else if (NAME_ONLY.has(c.name)) expect(all, c.name).toMatch(new RegExp(` ${c.name}( |\\n)`));
      else expect(all, c.name).toMatch(new RegExp(` ${c.name}\\(`));
      if (NAME_ONLY.has(c.name)) continue;
      for (const [n, p] of Object.entries(c.props)) if (p.required) expect(all, `${c.name}.${n}`).toContain(`${n}*`);
    }
    // One line says how to find the rest, with their count.
    expect(all).toContain(`${SEARCH_ONLY.size} more by keyword`);
    expect(all).toContain('iris_docs({query: "map"})');
  });
  it("gives the most used components every prop with what it takes, held to the catalog", () => {
    for (const [name, hints] of Object.entries(DETAILED)) {
      const c = CATALOG.find((x) => x.name === name);
      expect(c, name).toBeDefined();
      expect(Object.keys(hints).sort(), name).toEqual(Object.keys(c!.props).sort());
      const line = detailLine(name);
      for (const [n, p] of Object.entries(c!.props)) expect(line, `${name}.${n}`).toContain(`${n}${p.required ? "*" : ""}`);
    }
    expect(detailLine("Card")).toContain('state=done|live|waiting');
    expect(detailLine("Table")).toContain("pageSize=25");
  });
  it("names only real components in its lists, each in one tier", () => {
    const names = new Set(CATALOG.map((c) => c.name));
    for (const n of [...SEARCH_ONLY, ...NAME_ONLY, ...TAUGHT, ...Object.keys(DETAILED), ...REPORT_COMPONENTS]) expect(names.has(n), n).toBe(true);
    for (const n of SEARCH_ONLY) expect(NAME_ONLY.has(n) || n in DETAILED, n).toBe(false);
    for (const n of NAME_ONLY) expect(n in DETAILED, n).toBe(false);
    for (const n of TAUGHT) expect(SEARCH_ONLY.has(n) || NAME_ONLY.has(n) || n in DETAILED, n).toBe(false);
  });
  it("never sends a search-only component's name in the rules, where an agent would reach for it unindexed", () => {
    const rules = [mainInstructions("eager"), CODE_WORK_INSTRUCTIONS, ASK_INSTRUCTIONS, reportInstructions()].join("\n");
    for (const n of SEARCH_ONLY) expect(rules, n).not.toMatch(new RegExp(`<${n}\\b|\\b${n}\\b(?= for| to|,|\\.)`));
  });
  it("leaves the main instructions room under the cap", () => {
    // New rules go in only by tightening others: a section near the cap truncates silently in bb.
    expect(mainInstructions("eager").length).toBeLessThanOrEqual(3_800);
  });
  it("keeps the families in catalog order, each once", () => {
    const groups = indexSections()[1].groups;
    expect(new Set(groups).size).toBe(groups.length);
    expect([...groups].sort((a, b) => GROUPS.indexOf(a as never) - GROUPS.indexOf(b as never))).toEqual(groups);
  });
  it("keeps what every session pays for small", () => {
    // The rules, the index, the code-work section and iris_ask's text: everything bb sends with
    // every thread that learns all of Iris. Details load on demand.
    const always = fullInstructions("eager");
    expect(always).toBe([mainInstructions("eager"), ...indexSections().map((s) => s.text), CODE_WORK_INSTRUCTIONS, ASK_INSTRUCTIONS].join("\n\n"));
    // The marketplace listing promises under 4,000 tokens; 13,000 characters keeps that true.
    expect(always.length).toBeLessThan(13_000);
    // 12,868 before search took the unused components out; it may not grow back. The README and
    // site quote about 3,100 tokens (characters / 4).
    // Each new component adds a few words to its family's line, so the bound has a little room.
    expect(always.length).toBeLessThanOrEqual(12_600);
    expect(fullInstructions("balanced").length).toBeLessThanOrEqual(12_600);
  });
  it("teaches a visible worker only how to show a report's proof, in about 700 tokens", () => {
    const r = reportInstructions();
    expect(r.length).toBeLessThanOrEqual(2_800);
    for (const n of ["Acceptance", "Image", "Gallery", "Screens", "Compare", "Tests", "Delta", "Table"]) expect(r, n).toContain(`- ${n}: `);
    expect(r).toContain("final reply");
    // Only the report tools: iris_check and iris_docs.
    expect(r.match(/iris_\w+/g)?.sort()).toEqual(["iris_check", "iris_docs"]);
    expect(r).not.toContain("<state");
  });
  it("serves full docs on demand for every component", () => {
    for (const c of CATALOG) expect(docsFor([c.name]), c.name).toContain("Example:");
  });
});

describe("component search", () => {
  it("finds every component by its name and by each of its aliases", () => {
    for (const c of CATALOG) {
      expect(searchComponents(c.name)[0]?.name, c.name).toBe(c.name);
      for (const a of c.aliases ?? []) expect(searchComponents(a).slice(0, 3).map((x) => x.name), `${c.name} as ${a}`).toContain(c.name);
    }
  });
  it("finds components by what they show", () => {
    const top = (q: string, n = 1) => searchComponents(q).slice(0, n).map((c) => c.name);
    expect(top("map")).toEqual(["Map"]);
    expect(top("spreadsheet")).toEqual(["Sheet"]);
    expect(top("flame graph")).toEqual(["Flamegraph"]);
    expect(top("kanban")).toEqual(["Board"]);
    expect(top("time zone meeting")).toEqual(["TimeZones"]);
    expect(top("before after screenshots", 3)).toContain("Compare");
    expect(searchComponents("the of and")).toEqual([]);
    // The parts of compound names count as names.
    expect(top("heatmap", 3).sort()).toEqual(["CalendarHeatmap", "GeoHeatmap", "Heatmap"]);
    expect(top("tree", 3)).toContain("FileTree");
    expect(top("diagram", 3)).toContain("ErDiagram");
    expect(top("viewer")).toEqual(["PdfViewer"]);
    expect(top("schema diff")).toEqual(["SchemaDiff"]);
    // Single letters match nothing; "card" counts only on its own.
    expect(searchComponents("e")).toEqual([]);
    expect(top("card")).toEqual(["Card"]);
    expect(top("flame graph card", 2)).not.toContain("Card");
  });
  it("answers a query with the best match's props and example, and the next ones", () => {
    const r = docsSearch("pdf");
    expect(r).toContain("<PdfViewer>");
    expect(r).toContain("Example:");
    expect(docsSearch("zzqx")).toContain('Nothing matches "zzqx"');
  });
  it("points an unknown name at the closest components", () => {
    const r = docsFor(["Spreadsheet view"]);
    expect(r).toContain("not an Iris component name");
    expect(r).toContain("Sheet");
  });
});
