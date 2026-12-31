import { describe, expect, it } from "vitest";
import { check } from "../core/check";
import { parse } from "../core/parse";
import {
  digitIndex,
  displayOrder,
  finalAnswer,
  groupProposals,
  hasPlainSubmit,
  isAnswerShape,
  normalizeProposals,
  quickPickState,
  readAnswer,
  stateName,
  withOtherAnswers,
  readLevel,
  setItemNote,
  setPicks,
  submitLabel,
  togglePick,
} from "../core/proposals";
import { CATALOG } from "../core/catalog";

const ITEMS = [
  { id: "a", title: "Alpha", group: "Speed", recommended: true, impact: "high", effort: "S", risk: "low", evidence: ["Log line", { label: "file", href: "src/a.ts" }] },
  { id: "b", title: "Beta", group: "Polish", risk: "Touches the login flow" },
  { id: "c", title: "Gamma", group: "Speed", recommended: true },
  "Delta",
];

describe("Proposals data", () => {
  it("reads items, fills ids from titles and keeps risk as a level or as text", () => {
    const { items, problems } = normalizeProposals(ITEMS);
    expect(problems).toEqual([]);
    expect(items.map((i) => i.id)).toEqual(["a", "b", "c", "delta"]);
    expect(items[0]).toMatchObject({ riskLevel: "low", riskText: undefined, impact: "High", effort: "S", recommended: true, evidence: ["Log line", "[file](src/a.ts)"] });
    expect(items[1]).toMatchObject({ riskLevel: null, riskText: "Touches the login flow" });
    expect(readLevel("M")).toBe("medium");
    expect(readLevel("a lot")).toBeNull();
  });

  it("names problems: no title, repeated ids, not a list", () => {
    expect(normalizeProposals([{ id: "x" }]).problems[0]).toMatch(/needs a title/);
    const dup = normalizeProposals([{ id: "x", title: "One" }, { id: "x", title: "Two" }]);
    expect(dup.problems[0]).toMatch(/repeats the id "x"/);
    expect(dup.items.map((i) => i.id)).toEqual(["x", "x-2"]);
    // Ids made from titles never clash and never complain.
    expect(normalizeProposals(["Same", "Same"]).items.map((i) => i.id)).toEqual(["same", "same-2"]);
    expect(normalizeProposals("nope").problems[0]).toMatch(/needs a list/);
  });

  it("groups in first-seen order, ungrouped first, and numbers keys in that order", () => {
    const { items } = normalizeProposals(ITEMS);
    expect(groupProposals(items).map((g) => [g.name, g.items.map((i) => i.id)])).toEqual([
      [null, ["delta"]],
      ["Speed", ["a", "c"]],
      ["Polish", ["b"]],
    ]);
    expect(displayOrder(items).map((i) => i.id)).toEqual(["delta", "a", "c", "b"]);
    expect(digitIndex("1")).toBe(0);
    expect(digitIndex("9")).toBe(8);
    expect(digitIndex("0")).toBeNull();
    expect(digitIndex("a")).toBeNull();
  });

  it("builds the answer: picks in screen order, notes kept per item, empty notes dropped on send", () => {
    const { items } = normalizeProposals(ITEMS);
    let a = readAnswer(undefined, items);
    expect(a).toEqual({ picks: [], notes: {}, note: "" });
    a = togglePick(a, "b", items);
    a = togglePick(a, "a", items);
    expect(a.picks).toEqual(["a", "b"]);
    a = togglePick(a, "b", items);
    expect(a.picks).toEqual(["a"]);
    a = setItemNote(a, "a", "  keep it small ");
    a = setItemNote(a, "c", " ");
    a = { ...a, note: " go " };
    expect(finalAnswer(a, items)).toEqual({ picks: ["a"], notes: { a: "keep it small" }, note: "go" });
    expect(setItemNote(a, "a", "").notes).toEqual({ c: " " });
  });

  it("reads a state given as a list of ids, and drops ids and notes for items that don't exist", () => {
    const { items } = normalizeProposals(ITEMS);
    expect(readAnswer(["c", "zz", "a", "a"], items)).toEqual({ picks: ["c", "a"], notes: {}, note: "" });
    expect(readAnswer({ picks: ["b"], notes: { b: "x", zz: "y" }, note: "n" }, items)).toEqual({ picks: ["b"], notes: { b: "x" }, note: "n" });
    expect(isAnswerShape({ picks: [], notes: {}, note: "" })).toBe(true);
    expect(isAnswerShape(["a"])).toBe(false);
  });

  it("knows which quick pick is on and what the send button says", () => {
    const { items } = normalizeProposals(ITEMS);
    expect(quickPickState([], items)).toBe("none");
    expect(quickPickState(["c", "a"], items)).toBe("recommended");
    expect(quickPickState(["a", "b", "c", "delta"], items)).toBe("all");
    expect(quickPickState(["a"], items)).toBeNull();
    expect(setPicks(readAnswer(null, items), ["c", "a"], items).picks).toEqual(["a", "c"]);
    expect(submitLabel("Build", { picks: ["a", "c", "b"], notes: {}, note: "" })).toBe("Build 3");
    expect(submitLabel("Fix", { picks: [], notes: {}, note: "none of these" })).toBe("Send note");
    expect(submitLabel("Build", { picks: [], notes: { a: " " }, note: "" })).toBeNull();
  });

  it("finds a plain Submit (or its aliases) anywhere in the card, but not one with its own value", () => {
    const nodes = (src: string) => parse(src).nodes;
    expect(hasPlainSubmit(nodes(`<Card><Submit /></Card>`))).toBe(true);
    expect(hasPlainSubmit(nodes(`<Send label="Go" />`))).toBe(true);
    expect(hasPlainSubmit(nodes(`<Submit value={1} />`))).toBe(false);
    expect(hasPlainSubmit(nodes(`<Text>Submit</Text>`))).toBe(false);
  });
});

describe("Proposals review fixes", () => {
  it("never lets an id made from a title take an id the agent gave", () => {
    const { items } = normalizeProposals(["A", { id: "a", title: "Given" }, "A", { id: "a-2", title: "Also given" }]);
    expect(items.map((i) => i.id)).toEqual(["a-3", "a", "a-4", "a-2"]);
    expect(new Set(items.map((i) => i.id)).size).toBe(4);
  });

  it("keeps the picks in a state a plain <Submit> sends, and sends the card's other inputs with its own button", () => {
    expect(stateName("pick", true)).toBe("pick");
    expect(stateName(undefined, true)).toBe("proposals");
    expect(stateName(undefined, false)).toBeUndefined();
    const a = { picks: ["x"], notes: {}, note: "" };
    expect(withOtherAnswers({ pick: { picks: [] }, why: "because" }, "pick", a)).toEqual({ why: "because", picks: ["x"], notes: {}, note: "" });
    expect(withOtherAnswers({}, undefined, a)).toEqual(a);
  });

  it("drops notes for items that are gone", () => {
    const { items } = normalizeProposals(["One"]);
    expect(finalAnswer({ picks: ["one", "gone"], notes: { one: "a", gone: "b" }, note: "" }, items)).toEqual({ picks: ["one"], notes: { one: "a" }, note: "" });
  });
});

describe("Proposals in a card", () => {
  it("checks clean with items, flags a bad item list, and tries a bound answer both empty and full", () => {
    const ok = check(`<state pick={{ picks: [], notes: {}, note: "" }} />\n<Proposals bind="pick" items={[{ id: "a", title: "A" }, { id: "b", title: "B", recommended: true }]} />`);
    expect(ok.ok).toBe(true);
    expect(check(`<Proposals items={[{ id: "a" }]} />`).ok).toBe(false);
    expect(check(`<Proposals items={[{ id: "a", title: "A" }, { id: "a", title: "B" }]} />`).ok).toBe(false);
  });

  it("has an example that checks clean and aliases agents reach for", () => {
    const spec = CATALOG.find((c) => c.name === "Proposals")!;
    expect(check(spec.example).ok).toBe(true);
    expect(check(`<Recommendations items={["One", "Two"]} />`).ok).toBe(true);
  });
});
