import { describe, expect, it } from "vitest";
import { labelRoom, wrapLabel } from "../core/label-wrap";
import { stackLayout, statusColumn, statusTone, type StackColumn } from "../core/table-layout";
import { MIN_WIDE_COLUMN, spansColumn, widePlacement } from "../ui/wide";

type C = StackColumn & { key: string };
const col = (key: string, extra: Partial<C> = {}): C => ({ key, label: key, align: "left", ...extra });

describe("a stacked row", () => {
  // The most common table: number, name, a few short facts, a result and one long sentence.
  const cols: C[] = [
    col("n", { label: "#", align: "right" }),
    col("check", { label: "Check", avg: 22 }),
    col("device", { label: "Device", avg: 9 }),
    col("result", { label: "Result", status: true, avg: 4 }),
    col("runs", { label: "Runs", align: "right" }),
    col("time", { label: "Time", avg: 5 }),
    col("note", { label: "What happened", prose: true, wrap: true, fluid: true, avg: 100 }),
  ];
  it("is headed by its number and name, with the result as a chip and the sentence under it", () => {
    const s = stackLayout(cols);
    expect(s.index?.key).toBe("n");
    expect(s.head.key).toBe("check");
    expect(s.chips.map((c) => c.key)).toEqual(["result"]);
    expect(s.body?.key).toBe("note");
    expect(s.rest.map((c) => c.key)).toEqual(["device", "runs", "time"]);
  });
  it("heads a two-column table with the name and puts the sentence under it", () => {
    const s = stackLayout([col("area", { avg: 12 }), col("change", { prose: true, wrap: true, fluid: true, avg: 90 })]);
    expect(s.head.key).toBe("area");
    expect(s.body?.key).toBe("change");
    expect(s.rest).toEqual([]);
  });
  it("lets the sentence lead when there is no short name", () => {
    const s = stackLayout([col("note", { prose: true, wrap: true, fluid: true, avg: 90 }), col("ms", { align: "right" })]);
    expect(s.head.key).toBe("note");
    expect(s.body).toBeNull();
    expect(s.rest.map((c) => c.key)).toEqual(["ms"]);
  });
  it("skips a long text column when it picks the name", () => {
    const s = stackLayout([col("path", { avg: 80 }), col("owner", { avg: 6 }), col("why", { prose: true, avg: 70 })]);
    expect(s.head.key).toBe("owner");
    expect(s.rest.map((c) => c.key)).toEqual(["path"]);
  });
  it("puts at most two chips on the heading", () => {
    const s = stackLayout([col("name", { avg: 8 }), col("a", { status: true }), col("b", { status: true }), col("c", { status: true })]);
    expect(s.chips.map((c) => c.key)).toEqual(["a", "b"]);
    expect(s.rest.map((c) => c.key)).toEqual(["c"]);
  });
});

describe("status columns", () => {
  it("reads short values in a column named like a status", () => {
    expect(statusColumn("Result", ["Pass", "Fail", "Pass"])).toBe(true);
    expect(statusColumn("CI", ["green", "red"])).toBe(true);
  });
  it("reads status words whatever the column is called", () => {
    expect(statusColumn("Now", ["merged", "draft", "open"])).toBe(true);
  });
  it("leaves names, devices and sentences alone", () => {
    expect(statusColumn("Device", ["Small phone", "Tablet", "Desktop"])).toBe(false);
    expect(statusColumn("Owner", ["Kim", "Lee", "Kim"])).toBe(false);
    expect(statusColumn("Status", ["Waiting on the design review before anything else"])).toBe(false);
    expect(statusColumn("Result", ["1.2 s", "0.4 s", { $iris: "element" }])).toBe(false);
  });
  it("reads State and Risk as statuses only when their values are status words", () => {
    expect(statusColumn("State", ["California", "New York", "Texas"])).toBe(false);
    expect(statusColumn("State", ["open", "merged", "draft"])).toBe(true);
  });
  it("reads a toned column of short values as statuses", () => {
    expect(statusColumn("Jump", ["major", "minor"], true)).toBe(true);
  });
  it("gives only the unmistakable words a tone", () => {
    expect(statusTone("Pass")).toBe("good");
    expect(statusTone("failed")).toBe("bad");
    expect(statusTone("flaky")).toBe("warn");
    expect(statusTone("draft")).toBeNull();
  });
});

describe("chart category labels", () => {
  const measure = (s: string) => s.length * 6;
  it("wrap at word boundaries instead of ending in an ellipsis", () => {
    expect(wrapLabel("Markdown tables in replies", 60, 3, measure)).toEqual(["Markdown", "tables in", "replies"]);
    expect(wrapLabel("Cards", 60, 3, measure)).toEqual(["Cards"]);
  });
  it("shorten only what does not fit in the last line", () => {
    expect(wrapLabel("one two three four five six", 30, 2, measure)).toEqual(["one", "two…"]);
    expect(wrapLabel("Internationalization", 60, 2, measure)).toEqual(["Internati…"]);
  });
  it("get room for their longest word, within bounds", () => {
    expect(labelRoom(["Markdown tables in replies", "Cards"], 46, 120, measure)).toBe(48);
    expect(labelRoom(["a b"], 46, 120, measure)).toBe(46);
    expect(labelRoom(["Supercalifragilistic expialidocious"], 46, 120, measure)).toBe(120);
  });
});

describe("the wide block", () => {
  const column = { left: 300, width: 720 };
  const room = { left: 110, width: 1100 };
  it("lines up with the column when it needs nothing more", () => {
    expect(widePlacement(column, room, 0)).toEqual({ width: 720, offset: 190 });
  });
  it("grows as far as asked, centered on the column", () => {
    expect(widePlacement(column, room, 200)).toEqual({ width: 920, offset: 90 });
  });
  it("stays inside the room bb gives", () => {
    expect(widePlacement(column, room, 900)).toEqual({ width: 1100, offset: 0 });
    expect(widePlacement({ left: 110, width: 720 }, room, 200)).toEqual({ width: 920, offset: 0 });
  });
  it("never grows from a phone-width column", () => {
    expect(MIN_WIDE_COLUMN).toBeGreaterThan(390);
    expect(spansColumn(340, 358)).toBe(false);
  });
  it("grows only for a Table that spans the column, not one in a Row or Grid cell", () => {
    expect(spansColumn(688, 720)).toBe(true);
    expect(spansColumn(330, 720)).toBe(false);
  });
});
