import { describe, expect, it } from "vitest";
import { check } from "../core/check";
import { citedNumbers, citedText, normalizeSources, sourceProblems } from "../core/sources";

const errors = (src: string) => check(src).issues.filter((i) => i.severity === "error").map((i) => i.message).join("\n");

describe("sources", () => {
  it("numbers them in order, or by the numbers given", () => {
    expect(normalizeSources(["https://www.example.com/a/", "docs/a.md:4"]).sources).toMatchObject([
      { n: 1, title: "example.com/a", site: "example.com", url: "https://www.example.com/a/" },
      { n: 2, title: "a.md", file: "docs/a.md", line: 4 },
    ]);
    expect(normalizeSources([{ n: 3, title: "C" }, { n: 1, title: "A" }]).sources.map((s) => s.n)).toEqual([1, 3]);
    const twice = normalizeSources([{ n: 1, title: "A" }, { n: 1, title: "B" }]);
    expect(twice.sources.map((s) => s.n)).toEqual([1, 2]);
    expect(twice.problems).toEqual(["two sources are numbered 1"]);
  });
  it("reads what search tools print", () => {
    const [s] = normalizeSources({ results: [{ title: "T", link: "https://example.com/t", snippet: "“Words”", publishedDate: "2026-03", authors: ["A", "B"], publisher: "The Paper" }] }).sources;
    expect(s).toMatchObject({ site: "The Paper", quote: "Words", author: "A, B", when: { exact: "month" } });
    expect(normalizeSources([{ title: "T", date: "last spring" }]).sources[0]).toMatchObject({ dateText: "last spring" });
  });
  it("marks a source only when the data says so", () => {
    const flags = (o: object) => normalizeSources([{ title: "T", ...o }]).sources[0];
    expect(flags({ date: "1999" }).flag).toBeUndefined();
    expect(flags({ status: "ok" }).flag).toBeUndefined();
    expect(flags({ status: 200 }).flag).toBeUndefined();
    expect(flags({ status: 404 })).toMatchObject({ flag: "unreachable", flagNote: "HTTP 404" });
    expect(flags({ reachable: false }).flag).toBe("unreachable");
    expect(flags({ status: "outdated", statusNote: "for version 1" })).toMatchObject({ flag: "outdated", flagNote: "for version 1" });
  });
  it("never takes another scheme for a link", () => {
    expect(normalizeSources([{ title: "T", url: "javascript:alert(1)" }]).sources[0].url).toBeUndefined();
  });
});

describe("citations", () => {
  it("finds numbers, lists and ranges, but not links or code", () => {
    expect(citedNumbers("A [1]. B [2, 4] and [6-8], see [3](https://example.com), `x[9]`.")).toEqual([1, 2, 4, 6, 7, 8]);
    expect(citedNumbers("**bold [2]**\n\n- item [3]\n- item[3]")).toEqual([2, 3]);
  });
  it("reads paragraphs, headings and lists", () => {
    expect(citedText("# Title\nOne\ntwo [1]\n\n- a\n- b\n1. c").map((b) => b.kind)).toEqual(["h", "p", "ul", "ol"]);
    expect(citedText("One\ntwo")).toEqual([{ kind: "p", parts: [{ kind: "text", text: "One two" }] }]);
  });
  it("reports a number with no source", () => {
    expect(sourceProblems(["https://example.com"], "A [1] B [2]")).toEqual(["the text cites [2], and there is no source with that number"]);
    expect(errors(`<Sources items={["https://example.com"]}>\nA [1] and B [5].\n</Sources>`)).toContain("[5]");
    expect(errors(`<Sources items={["https://example.com"]}>\nA [1].\n</Sources>`)).toBe("");
  });
});
