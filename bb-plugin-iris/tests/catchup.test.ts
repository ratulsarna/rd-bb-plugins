import { describe, expect, it } from "vitest";
import { catchSections, catchSummary, lastLooked, mergeCatch, readCatchItems, readSince } from "../core/catchup";

const now = new Date(2026, 4, 14, 22, 30).getTime();
const MIN = 60_000;
const ago = (m: number) => now - m * MIN;

describe("CatchUp items", () => {
  it("reads kinds in the words people use and keeps the reading order", () => {
    const { items, problems } = readCatchItems(
      [
        { kind: "done", title: "Docs", at: "20 min ago" },
        { kind: "merged", title: "Cart fix", href: "https://github.com/acme/shop/pull/4" },
        { kind: "decision", title: "Use one queue", detail: "Simpler to run" },
        { kind: "Question", title: "Which region?", thread: "thr_region1" },
        { kind: "error", title: "Nightly import" },
        { kind: "in progress", title: "Search index" },
      ],
      now,
    );
    expect(problems).toEqual([]);
    expect(catchSections(items, null).sections.map((s) => s.kind)).toEqual(["waiting", "failed", "landed", "decided", "finished", "running"]);
    expect(items[3].threadId).toBe("thr_region1");
    expect(items[0].at).toBe(ago(20));
  });

  it("says what it can't read", () => {
    expect(readCatchItems("x", now).problems[0]).toMatch(/list of/);
    const r = readCatchItems([{ kind: "done" }, { kind: "party", title: "x" }, { title: "y" }], now);
    expect(r.items).toEqual([]);
    expect(r.problems).toEqual(["1 item has no title", 'kind is "party", nothing: use waiting, failed, landed, decided, finished, running']);
  });

  it("drops links that aren't https and thread ids that aren't ones", () => {
    const [i] = readCatchItems([{ kind: "done", title: "x", href: "javascript:1", thread: "../../etc" }], now).items;
    expect(i).toMatchObject({ href: null, threadId: null });
  });

  it("leaves out what is older than since, but never what waits or runs", () => {
    const { items } = readCatchItems([{ kind: "done", title: "old", at: ago(300) }, { kind: "done", title: "new", at: ago(5) }, { kind: "waiting", title: "q", at: ago(400) }, { kind: "running", title: "r", at: ago(500) }], now);
    const m = catchSections(items, ago(60));
    expect(m.total).toBe(3);
    expect(m.older).toBe(1);
  });

  it("sums it up in one line", () => {
    const mk = (kind: string, n: number) => Array.from({ length: n }, (_, k) => ({ kind, title: `${kind} ${k}` }));
    const sum = (rows: unknown[], since: number | null) => catchSummary(catchSections(readCatchItems(rows, now).items, since), since, now);
    const since = new Date(2026, 4, 14, 21, 40).getTime();
    expect(sum([...mk("landed", 3), ...mk("failed", 1), ...mk("waiting", 2)], since)).toBe("3 landed, 1 failed, 2 wait on you since 9:40 PM");
    expect(sum([...mk("waiting", 1), ...mk("running", 2)], since)).toBe("1 waits on you since 9:40 PM. 2 still running");
    expect(sum(mk("running", 1), since)).toBe("Nothing new since 9:40 PM, 1 still running");
    expect(sum([], since)).toBe("Nothing new since 9:40 PM");
  });

  it("joins the agent's words with bb's states", () => {
    const given = readCatchItems([{ kind: "running", title: "Moved the importer to the queue", thread: "thr_import1" }, { kind: "decided", title: "Keep one queue", thread: "thr_import1" }], now).items;
    const live = readCatchItems([{ kind: "failed", title: "Importer", threadId: "thr_import1", at: ago(3) }, { kind: "landed", title: "Fix" }], now).items;
    const out = mergeCatch(given, live);
    expect(out.map((i) => [i.kind, i.title])).toEqual([["failed", "Moved the importer to the queue"], ["decided", "Keep one queue"], ["landed", "Fix"]]);
  });
});

describe("when the person last looked", () => {
  it("is the last trace before the latest absence of an hour", () => {
    // Back for ten minutes after three hours away.
    expect(lastLooked([ago(1), ago(10), ago(190), ago(200)], now)).toBe(ago(190));
    // Asked right after coming back, nothing else yet.
    expect(lastLooked([ago(0), ago(500)], now)).toBe(ago(500));
    // Still away: a card drawn on its own.
    expect(lastLooked([ago(75)], now)).toBe(ago(75));
    expect(lastLooked([ago(5), ago(20)], now)).toBeNull();
    expect(lastLooked([], now)).toBeNull();
  });

  it("reads the since prop", () => {
    expect(readSince(undefined, now)).toEqual({ ok: true, at: null });
    expect(readSince("last-visit", now)).toEqual({ ok: true, at: null });
    expect(readSince("2h", now)).toEqual({ ok: true, at: ago(120) });
    expect(readSince("whenever", now)).toMatchObject({ ok: false });
    expect(readSince("in 2h", now)).toMatchObject({ ok: false });
  });
});
