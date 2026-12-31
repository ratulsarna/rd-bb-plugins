import { describe, expect, it } from "vitest";
import { componentImages } from "../core/card-images";
import { MAX_STEPS, isLinear, layoutFlow, readFlow } from "../core/screenflow";

const arrows = (steps: unknown) => readFlow(steps).links.map((l) => `${l.from}${l.back ? "<" : ">"}${l.to}${l.label ? ` ${l.label}` : ""}`);

describe("reading a flow", () => {
  it("links each step to the one after it", () => {
    const m = readFlow([{ title: "A", src: "a.png", action: "taps Go" }, { title: "B", src: "b.png" }, "shots/c.png"]);
    expect(m.links.map((l) => [l.from, l.to, l.label])).toEqual([[0, 1, "taps Go"], [1, 2, null]]);
    expect(m.steps[2]).toMatchObject({ title: "c.png", src: "shots/c.png" });
    expect(isLinear(m)).toBe(true);
  });

  it("branches when next names more than one, by id or title", () => {
    expect(arrows([{ id: "a", title: "A", next: [{ to: "b", label: "yes" }, "Third"] }, { id: "b", title: "B" }, { id: "c", title: "Third" }, { title: "D" }])).toEqual(["0>1 yes", "0>2", "2>3"]);
  });

  it("ends at null, and draws a loop as a way back", () => {
    expect(arrows([{ id: "a", next: "b" }, { id: "b", next: ["a", "c"] }, { id: "c", next: null }, { id: "d" }])).toEqual(["0>1", "1<0", "1>2"]);
  });

  it("ends at \"end\", unless a step goes by that name", () => {
    expect(arrows([{ id: "a", next: "end" }, { id: "b" }])).toEqual([]);
    expect(arrows([{ id: "a", next: "end" }, { id: "b", next: null }, { id: "end" }])).toEqual(["0>2"]);
  });

  it("keeps the way in to a step that a later one goes back to", () => {
    expect(arrows([{ id: "cart" }, { id: "pay", next: ["done", "declined"] }, { id: "done", next: null }, { id: "declined", next: "pay" }])).toEqual(["0>1", "1>2", "1>3", "3<1"]);
  });

  it("says when next leads nowhere", () => {
    expect(readFlow([{ title: "A", next: "Nope" }, { title: "B" }]).problems[0]).toMatch(/"A" leads to "Nope"/);
    expect(readFlow(5).problems[0]).toMatch(/needs steps/);
    expect(readFlow([]).problems).toEqual([]);
  });

  it("caps long flows and counts the rest", () => {
    expect(readFlow(Array.from({ length: MAX_STEPS + 3 }, () => ({ src: "x" })))).toMatchObject({ more: 3 });
  });

  it("survives long loops and every step pointing everywhere", () => {
    const all = Array.from({ length: 60 }, (_, k) => `${k + 1}`);
    const m = readFlow(all.map(() => ({ next: all })));
    expect(() => layoutFlow(m)).not.toThrow();
  });
});

describe("laying it out", () => {
  const at = (steps: unknown) => {
    const m = readFlow(steps);
    const f = layoutFlow(m);
    return { cells: f.cells.map((c) => `${c.col},${c.lane}`), via: m.links.filter((l) => !l.back).map((l) => f.via.get(l)), size: [f.cols, f.lanes] };
  };

  it("gives each branch a lane and joins them after", () => {
    expect(at([{ id: "a", next: ["b", "c"] }, { id: "b", next: "d" }, { id: "c", next: "d" }, { id: "d" }])).toEqual({ cells: ["0,0", "1,0", "1,1", "2,0"], via: [0, 1, 0, 0], size: [3, 2] });
  });

  it("takes a shortcut around the steps it skips", () => {
    const f = at([{ id: "a", next: ["b", "c"] }, { id: "b", next: "c" }, { id: "c" }]);
    expect(f.cells).toEqual(["0,0", "1,0", "2,0"]);
    expect(f.via).toEqual([0, 1, 0]);
  });

  it("never puts two steps in one place", () => {
    const f = at(Array.from({ length: 20 }, (_, k) => ({ id: `s${k}`, next: [`s${(k * 7) % 20}`, `s${(k * 3 + 1) % 20}`] })));
    expect(new Set(f.cells).size).toBe(20);
  });
});

it("hands its images to the viewer in order", () => {
  expect(componentImages("ScreenFlow", { steps: [{ title: "A", src: "a.png", note: "first" }, { title: "B" }, { title: "C", src: "c.png" }] })).toEqual([
    { src: "a.png", alt: "A", caption: "1. A · first" },
    { src: "c.png", alt: "C", caption: "3. C" },
  ]);
});
