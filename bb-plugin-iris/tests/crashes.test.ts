import { describe, expect, it, vi } from "vitest";
import { MAX_GROUPS, readCount, readCrashes, seenLabel, versionSpan } from "../core/crashes";

const titles = (input: unknown, options = {}) => readCrashes(input, options).groups.map((g) => g.title);

describe("ranking crash groups", () => {
  it("puts new and regressed first, then the most users, then events; settled ones last", () => {
    expect(
      titles([
        { title: "small", users: 2, count: 900 },
        { title: "fixed", users: 999, status: "resolved" },
        { title: "big", users: 50 },
        { title: "tie", users: 2, count: 1000 },
        { title: "back", users: 1, regressed: true },
        { title: "new", users: 3, new: true },
        { title: "unknown", count: 5 },
      ]),
    ).toEqual(["new", "back", "big", "tie", "small", "unknown", "fixed"]);
  });

  it("marks groups first seen in the judged version as new", () => {
    const { groups } = readCrashes([{ title: "a", users: 1, firstVersion: "2.4.0" }, { title: "b", users: 1, firstVersion: "2.4.01" }], { version: "2.4.0" });
    expect(groups.map((g) => g.mark)).toEqual(["new", null]);
  });

  it("caps very long lists and counts the rest", () => {
    const { groups, more } = readCrashes(Array.from({ length: MAX_GROUPS + 5 }, (_, k) => ({ title: `e${k}`, users: k })));
    expect([groups.length, more]).toEqual([MAX_GROUPS, 5]);
    expect(groups[0].title).toBe(`e${MAX_GROUPS + 4}`);
  });
});

describe("reading exports", () => {
  it("reads an error tracker's issue list", () => {
    const { groups, problems } = readCrashes([
      { id: "1", shortId: "WEB-1", title: "TypeError: x is undefined", culprit: "render in main", permalink: "https://errors.example.com/1", count: "1,150", userCount: 40, firstSeen: "2026-01-02T21:19:55Z", lastSeen: "2026-01-06T21:19:55Z", status: "unresolved", substatus: "regressed", type: "error", metadata: { type: "TypeError", value: "x is undefined", filename: "main.js", function: "render" }, stats: { "24h": [[1541455200, 473], [1541458800, 914]] }, firstRelease: { version: "1.0.0" }, lastRelease: { shortVersion: "1.2.0" } },
      { id: "2", metadata: { type: "KeyError", value: "'id'" }, count: "3", userCount: 0, status: "ignored", stats: {} },
    ]);
    expect(problems).toEqual([]);
    expect(groups[0]).toMatchObject({ title: "TypeError: x is undefined", frame: "render in main", file: "main.js", count: 1150, users: 40, mark: "regressed", status: "open", trend: [473, 914], firstVersion: "1.0.0", lastVersion: "1.2.0", url: "https://errors.example.com/1", firstSeen: Date.parse("2026-01-02T21:19:55Z") });
    expect(groups[1]).toMatchObject({ title: "KeyError: 'id'", status: "ignored", trend: [] });
  });

  it("groups one row per crash by issue, counting installs as users", () => {
    const event = (issue: string, install: string, time: string, build: string) => ({ issue_id: issue, event_timestamp: time, installation_uuid: install, application: { display_version: "2.0", build_version: build }, blame_frame: { file: "Cart.swift", symbol: "Cart.total()", line: 42 }, exceptions: [{ type: "Fatal", title: "Index out of range", exception_message: "count is 0", blamed: true, frames: [{ symbol: "Cart.total()", file: "Cart.swift", line: 42, library: "Shop" }, { symbol: "main", library: "Shop" }] }] });
    const { groups } = readCrashes([event("a", "u1", "2026-01-02 10:00:00 UTC", "10"), event("a", "u1", "2026-01-03 10:00:00 UTC", "11"), event("a", "u2", "2026-01-04 10:00:00 UTC", "12"), event("b", "u1", "2026-01-04 10:00:00 UTC", "12")]);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ id: "a", title: "Index out of range", frame: "Cart.total()", count: 3, users: 2, firstVersion: "2.0 (10)", lastVersion: "2.0 (12)", message: "count is 0" });
    expect(groups[0].trend.reduce((a, b) => a + b, 0)).toBe(3);
    expect(groups[0].stack).toBe("Index out of range: count is 0\n    at Cart.total() (Cart.swift:42)\n    at main (Shop)");
  });

  it("never calls a group new from one row per crash: the export may start at that version", () => {
    const rows = [1, 2, 3].map((k) => ({ issue_id: `i${k}`, event_timestamp: `2026-01-0${k} 10:00:00 UTC`, application: { display_version: "2.4.0", build_version: "10" }, error_type: `E${k}` }));
    const { groups } = readCrashes(rows, { version: "2.4.0" });
    expect(groups.map((g) => [g.mark, g.firstVersion, g.earliestHere])).toEqual(Array(3).fill([null, "2.4.0 (10)", true]));
  });

  it("reads each event's date once", () => {
    const parse = vi.spyOn(Date, "parse");
    try {
      const rows = Array.from({ length: 2000 }, (_, k) => ({ issue_id: "a", event_id: `${k}`, event_timestamp: new Date(1.767e12 + ((k * 7919) % 2000) * 60_000).toISOString(), title: "x" }));
      parse.mockClear();
      const { groups } = readCrashes(rows);
      expect(parse.mock.calls.length).toBeLessThanOrEqual(2000);
      expect(groups[0]).toMatchObject({ count: 2000, firstSeen: 1.767e12, lastSeen: 1.767e12 + 1999 * 60_000 });
    } finally {
      parse.mockRestore();
    }
  });

  it("finds the list inside a wrapper, JSON text and short spellings", () => {
    expect(titles({ issues: [{ error: "x", affected: 1 }] })).toEqual(["x"]);
    expect(titles('[{"exception":"E","message":"m","users":1}]')).toEqual(["E: m"]);
    expect([readCount("1.2k"), readCount("3m"), readCount("-"), readCount(-1), readCount("1,204")]).toEqual([1200, 3_000_000, null, null, 1204]);
  });

  it("only keeps https links", () => {
    const url = (u: string) => readCrashes([{ title: "a", users: 1, url: u }]).groups[0].url;
    // The view names the address's host, so one that can't be read must not get that far.
    for (const bad of ["javascript:alert(1)", "http://example.com", "https://", "https:// ", "https://[", "https://a b.example"]) expect(url(bad), bad).toBeNull();
    expect(url("https://errors.example.com/1")).toBe("https://errors.example.com/1");
  });

  it("says what is wrong", () => {
    expect(readCrashes(5).problems[0]).toMatch(/needs groups/);
    expect(readCrashes("nope").problems[0]).toMatch(/isn't JSON/);
    expect(readCrashes([{ users: 3 }, { title: "a", users: 1 }]).problems[0]).toMatch(/1 of 2 rows has no title/);
    expect(readCrashes([{ title: "a" }, { title: "b" }]).problems[0]).toMatch(/need users or count/);
    expect(readCrashes([]).problems).toEqual([]);
  });
});

it("writes times and versions plainly", () => {
  const now = Date.parse("2026-01-10T12:00:00Z");
  expect(seenLabel(now - 3 * 3_600_000, now)).toBe("3 h ago");
  expect(seenLabel(Date.parse("2026-01-02T12:00:00Z"), now)).toBe("Jan 2");
  expect(seenLabel("yesterday", now)).toBe("yesterday");
  expect(versionSpan({ firstVersion: "1", lastVersion: "2" })).toBe("1 to 2");
  expect(versionSpan({ firstVersion: "1", lastVersion: null })).toBe("since 1");
});
