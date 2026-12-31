import { describe, expect, it } from "vitest";
import { claimsLine, normalizeClaims, orderClaims, readVerdict } from "../core/claims";
import { check } from "../core/check";
import { evidenceLabel, fileRef, inline, readEvidence, readWhen, ageLabel, whenLabel } from "../core/proof";

const errors = (src: string) => check(src).issues.filter((i) => i.severity === "error").map((i) => i.message).join("\n");

describe("verdicts", () => {
  it("reads the words people use", () => {
    const want: Record<string, unknown[]> = {
      confirmed: [true, "true", "Supported", "correct", "verified", "yes", "✅", "✅ Confirmed", "**Confirmed**", "passed"],
      refuted: [false, "false", "wrong", "Incorrect", "not true", "disproved", "contradicted", "does not hold", "❌", "invalid"],
      partly: ["partly", "partially true", "mixed", "mostly true", "half-true", "overstated", "Partially supported"],
      unproven: ["unproven", "unsupported", "not verified", "Unverified", "unknown", "inconclusive", "not enough evidence", "pending", "?", "couldn't be: not yet checked"],
    };
    for (const [v, words] of Object.entries(want)) for (const w of words) expect(readVerdict(w), String(w)).toBe(v);
  });
  it("never guesses a word it doesn't know", () => {
    expect(readVerdict("banana")).toBeNull();
    expect(readVerdict("")).toBeNull();
    const m = normalizeClaims([{ claim: "A", verdict: "banana" }, { claim: "B" }]);
    expect(m.claims.map((c) => c.verdict)).toEqual(["unproven", "unproven"]);
    expect(m.problems).toHaveLength(1);
    expect(m.problems[0]).toContain('"banana" isn\'t a verdict');
  });
});

describe("claims", () => {
  it("reads rows by common names, and nested or mapped lists", () => {
    const rows = [{ statement: "A", status: "supported", source: "https://example.com/a", checkedBy: "tests", date: "2026-11-04" }, { Claim: "B", Verdict: "wrong", Actually: "C" }];
    const m = normalizeClaims({ claims: rows });
    expect(m.claims[0]).toMatchObject({ claim: "A", verdict: "confirmed", by: "tests", evidence: [{ url: "https://example.com/a" }] });
    expect(m.claims[1]).toMatchObject({ claim: "B", verdict: "refuted", correction: "C" });
    expect(normalizeClaims({ "Water is wet": true, "It rains": { verdict: "partly", note: "sometimes" } }).claims).toMatchObject([{ claim: "Water is wet", verdict: "confirmed" }, { claim: "It rains", verdict: "partly", note: "sometimes" }]);
  });
  it("reads lists of cells and pipe tables shaped claim | verdict | evidence", () => {
    expect(normalizeClaims([["A", "true", "a.ts:3"], ["B", "false"]]).claims).toMatchObject([{ verdict: "confirmed", evidence: [{ file: "a.ts", line: 3 }] }, { verdict: "refuted" }]);
    const m = normalizeClaims("| Claim | Verdict | Evidence |\n|---|:-:|---|\n| A \\| B | supported | src/a.ts:12-20 |\n| C | refuted | |");
    expect(m.problems).toEqual([]);
    expect(m.claims).toMatchObject([{ claim: "A | B", verdict: "confirmed", evidence: [{ file: "src/a.ts", line: 12, endLine: 20 }] }, { claim: "C", verdict: "refuted", evidence: [] }]);
  });
  it("puts what doesn't hold first and keeps the order inside each verdict", () => {
    const m = normalizeClaims([{ claim: "1", verdict: true }, { claim: "2", verdict: "partly" }, { claim: "3" }, { claim: "4", verdict: false }, { claim: "5", verdict: false }]);
    expect(orderClaims(m.claims).map((c) => c.claim)).toEqual(["4", "5", "3", "2", "1"]);
    expect(claimsLine(m)).toBe("1 of 5 claims confirmed");
    expect(claimsLine(normalizeClaims([{ claim: "1", verdict: true }]))).toBe("The claim is confirmed");
    expect(claimsLine(normalizeClaims([{ claim: "1", verdict: true }, { claim: "2", verdict: "yes" }]))).toBe("All 2 claims confirmed");
  });
  it("says what is wrong with the data", () => {
    expect(normalizeClaims(42).problems[0]).toContain("items takes a list");
    expect(errors(`<Claims items={[{verdict: "true"}]} />`)).toContain("claim 1 has no claim text");
    expect(errors(`<Claims items={[{claim: "A", verdict: "maybe"}]} />`)).toBe("");
  });
  it("reads a thousand rows quickly", () => {
    const rows = Array.from({ length: 1000 }, (_, k) => ({ claim: `Claim ${k}`, verdict: k % 3 === 0, evidence: [`src/f${k}.ts:${k}`, "a quote \"x\""] }));
    const t = performance.now();
    expect(normalizeClaims(rows).claims).toHaveLength(1000);
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe("evidence", () => {
  it("tells files, links, commands, quotes and words apart", () => {
    expect(readEvidence("src/a.ts:12")).toEqual([{ file: "src/a.ts", line: 12 }]);
    expect(readEvidence("src/a.ts#L4-L9")).toEqual([{ file: "src/a.ts", line: 4, endLine: 9 }]);
    expect(readEvidence("`src/a.ts`")).toEqual([{ file: "src/a.ts" }]);
    expect(readEvidence("https://example.com/x, src/a.ts:3")).toEqual([{ url: "https://example.com/x" }, { file: "src/a.ts", line: 3 }]);
    expect(readEvidence("[the log](logs/run.txt:8)")).toEqual([{ label: "the log", file: "logs/run.txt", line: 8 }]);
    expect(readEvidence("$ npm test\n42 passed")).toEqual([{ command: "npm test", output: "42 passed" }]);
    expect(readEvidence('"It works"')).toEqual([{ quote: "It works" }]);
    expect(readEvidence("Seen twice, in both logs")).toEqual([{ text: "Seen twice, in both logs" }]);
    expect(readEvidence({ file: "a.ts", lines: [3, 7], quote: "“x”" })).toEqual([{ file: "a.ts", line: 3, endLine: 7, quote: "x" }]);
    expect(readEvidence({ source: "The manual", quote: "x" })).toEqual([{ label: "The manual", quote: "x" }]);
    expect(readEvidence([null, "", {}])).toEqual([]);
  });
  it("doesn't take words, versions or sites for files", () => {
    for (const s of ["pass/fail", "3.5", "1.2.3", "localhost:3000", "example.com", "example.com/docs", "42", "javascript:alert(1)", "two words.ts"]) expect(fileRef(s), s).toBeNull();
    for (const s of ["a.ts", "./run", ".env", "$BB_THREAD_STORAGE/x/y.png", "docs/index.md", "/etc/hosts", "bin/run:12"]) expect(fileRef(s), s).not.toBeNull();
  });
  it("labels them", () => {
    expect(evidenceLabel({ file: "$BB_THREAD_STORAGE/a.log", line: 3, endLine: 5 })).toBe("a.log:3-5");
    expect(evidenceLabel({ url: "https://www.example.com/a/" })).toBe("example.com/a");
  });
});

describe("inline text", () => {
  it("reads marks, and links only to https and files", () => {
    expect(inline("a **b `c`** _d_")).toEqual([{ kind: "text", text: "a " }, { kind: "strong", parts: [{ kind: "text", text: "b " }, { kind: "code", text: "c" }] }, { kind: "text", text: " " }, { kind: "em", parts: [{ kind: "text", text: "d" }] }]);
    expect(inline("[x](javascript:alert) [y](https://e.com) [z](a/b.ts:3)")).toEqual([{ kind: "text", text: "[x](javascript:alert) " }, { kind: "link", text: "y", url: "https://e.com" }, { kind: "text", text: " " }, { kind: "link", text: "z", file: "a/b.ts", line: 3 }]);
    expect(inline("see [1]")).toEqual([{ kind: "text", text: "see [1]" }]);
  });
  it("reads a long hostile run in linear time", () => {
    const t = performance.now();
    inline("*a".repeat(20_000));
    inline("[".repeat(20_000));
    inline("[1,".repeat(20_000), true);
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe("dates", () => {
  const now = Date.parse("2026-11-04T12:00:00Z");
  const read = (v: unknown) => {
    const w = readWhen(v);
    return w && [whenLabel(w), ageLabel(w, now)];
  };
  it("keeps a date as exact as it was given, with its age", () => {
    expect(read("2024")).toEqual(["2024", "2 years ago"]);
    expect(read(2026)).toEqual(["2026", "this year"]);
    expect(read("2026-02")).toEqual(["Feb 2026", "9 months ago"]);
    expect(read("2026-11-04")).toEqual(["Nov 4, 2026", "today"]);
    expect(read("2026-11-03")).toEqual(["Nov 3, 2026", "yesterday"]);
    expect(read("2026-10-10")).toEqual(["Oct 10, 2026", "25 days ago"]);
    expect(read("2023-11-05")).toEqual(["Nov 5, 2023", "2 years ago"]);
    expect(read("18 Mar 2026")).toEqual(["Mar 18, 2026", "7 months ago"]);
    expect(read("2027-01-01")).toEqual(["Jan 1, 2027", null]);
  });
  it("reads nothing into what isn't a date", () => {
    for (const v of ["recently", "v2", "", null, "2026-13", "12", {}]) expect(readWhen(v), String(v)).toBeNull();
  });
});

describe("negated verdicts", () => {
  it("never reads a negation as confirmed", () => {
    for (const v of ["could not be verified", "couldn't be verified", "couldn\u2019t be verified", "isn't true", "not valid", "no longer true", "never proven right", "hardly accurate", "not yet supported"]) expect(readVerdict(v), v).not.toBe("confirmed");
    for (const v of ["not entirely true", "not fully supported"]) expect(readVerdict(v), v).toBe("partly");
    for (const v of ["true", "verified", "\u2713 checked", "yes"]) expect(readVerdict(v), v).toBe("confirmed");
  });
});
