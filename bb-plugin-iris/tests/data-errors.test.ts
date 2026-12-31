import { expect, it } from "vitest";
import { jsonBreaksAt, parseDataFile } from "../core/data";
import { normalizeGraph } from "../core/gitgraph";
import { readApi } from "../core/openapi";
import { normalizeSizes } from "../core/treemap";

const error = (path: string, text: string) => {
  const r = parseDataFile(path, text);
  return r.ok ? "" : r.error;
};

it("says where a data file broke and never quotes what it holds", () => {
  expect(error("prod.json", 'DB_PASSWORD=hunter2')).toBe("prod.json is not valid JSON: something is off at line 1, column 1");
  expect(error("a.json", '{\n  "a": 1,\n}')).toBe("a.json is not valid JSON: something is off at line 3, column 1");
  expect(error("a.json", '{"a": [1, 2')).toMatch(/^a\.json is not valid JSON: (it ends too early|something is off at line 1, column 12)$/);
  expect(error("runs.jsonl", '{"a":1}\n\n{"key": hunter2}')).toBe("runs.jsonl is not valid JSONL: line 3 can't be read");
  expect(error("a.json", '{"token": hunter2}')).not.toContain("hunter");
});

it("names the line of the mistakes people make most", () => {
  expect(error("a.json", '{\n  "files": [1,\n    2,\n  ]\n}')).toBe("a.json is not valid JSON: something is off at line 4, column 3");
  expect(error("a.json", "{\n  'a': 1\n}")).toBe("a.json is not valid JSON: something is off at line 2, column 3");
  expect(error("a.json", '{"a": 1}\n{"b": 2}')).toBe("a.json is not valid JSON: something is off at line 2, column 1");
  expect(error("a.json", "")).toBe("a.json is not valid JSON: it ends too early");
});

it("finds a break exactly when the parser does", () => {
  const good = ["{}", "[]", " [1, -2.5e+3, true, null, \"a\\u00e9\\n\"] ", '{"a":{"b":[{}, []]},"c":""}', "0", '"x"'];
  const bad = ["[1,]", '{"a":1,}', "{,}", "[}", '{"a" 1}', '{"a":}', "01", "1.", "tru", "nullx", '"\\x"', '"a\nb"', '"\\', "[1 2]", "]", "{} {}", "-", '{"a":1'];
  for (const s of good) expect([s, jsonBreaksAt(s)]).toEqual([s, null]);
  for (const s of bad) {
    expect(() => JSON.parse(s)).toThrow();
    expect([s, jsonBreaksAt(s)]).not.toEqual([s, null]);
  }
});

it("never quotes a text it can't read, in any component that parses one", () => {
  const json = '{"files":[{"size":1}, DB_PASSWORD=hunter2 ]}';
  const plain = "DB_PASSWORD=hunter2";
  for (const text of [json, plain, `\n\n${plain}`]) {
    const said = [...normalizeSizes(text).problems, ...normalizeGraph(text).problems, ...readApi(text).problems];
    expect(said).toHaveLength(3);
    expect(said.join("\n")).not.toMatch(/hunter|PASSW/);
  }
  expect(normalizeSizes(`\n\n${plain}`).problems[0]).toMatch(/^line 3 is not/);
});
