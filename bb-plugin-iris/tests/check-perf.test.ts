// Inputs a hostile or broken block can hold, timed: each scan stays linear. Before these fixes the
// same inputs took seconds (plainText 8 s, isReactApp 30 s, cardTitle near 1 s at 100 KB).
import { describe, expect, it } from "vitest";
import { plainText } from "../core/web";
import { cardTitle, firstCardTitle } from "../core/pins";
import { cardsInMessage } from "../core/cards";
import { placeholders } from "../core/l10n";
import { CardRuntime, compile, type LoadAnswer, type LoadResult } from "../core/program";
import { isReactApp } from "../server/checks";

const timed = (fn: () => unknown) => {
  const start = performance.now();
  fn();
  return performance.now() - start;
};

describe("linear scans", () => {
  it("strips tags from a run of unclosed < quickly, and the same as before on real HTML", () => {
    expect(timed(() => plainText("<".repeat(40_000)))).toBeLessThan(500);
    expect(timed(() => plainText("<a ".repeat(200_000)))).toBeLessThan(500);
    expect(plainText('<p>Photo by <a href="x">Jane</a> &amp; co</p>')).toBe("Photo by Jane & co");
    expect(plainText("a < b")).toBe("a < b");
  });

  it("tells a React module from markup quickly on any input", () => {
    expect(timed(() => isReactApp("import x\n".repeat(20_000)))).toBeLessThan(500);
    expect(timed(() => isReactApp("\n".repeat(200_000) + "x"))).toBeLessThan(500);
    expect(isReactApp('import { useState } from "react";\nexport default function App() {}')).toBe(true);
    expect(isReactApp('import {\n  useState,\n  useEffect,\n} from "react"\n')).toBe(true);
    expect(isReactApp('import { Card } from "iris";')).toBe(true);
    expect(isReactApp('<Card title="import from react">x</Card>')).toBe(false);
    expect(isReactApp('import x from "./local";\n<Card />')).toBe(false);
  });

  it("finds a card's title in one pass, with the old rules", () => {
    expect(timed(() => cardTitle("<Card ".repeat(16_666)))).toBeLessThan(500);
    expect(timed(() => cardsInMessage("m", "```iris\n" + "<Card ".repeat(16_666) + "\n```"))).toBeLessThan(500);
    expect(cardTitle('<Card state="live" title="Build">')).toBe("Build");
    expect(cardTitle('<Card title="a > b">x</Card>')).toBe("a > b");
    expect(cardTitle('<Cards title="no">x</Cards><Card title="yes">')).toBe("yes");
    expect(cardTitle('<Card tone="good">x</Card><Card title="second">')).toBe("second");
    expect(cardTitle('<Card title="">x</Card>', "fallback")).toBe("fallback");
    expect(firstCardTitle(`<Card title="${"x".repeat(121)}">`)).toBeNull();
  });

  it("reads placeholders from at most 20,000 characters", () => {
    expect(timed(() => placeholders("{a".repeat(200_000)))).toBeLessThan(500);
    expect(placeholders("Hi {name}, you have %d items")).toEqual(["%d", "{name}"]);
  });
});

describe("card runtime", () => {
  it("looks up lets by name, the first declaration winning", () => {
    const rt = new CardRuntime(compile("<let a={1} />\n<let a={2} />\n<let b={a + 1} />"));
    expect(rt.hasLet("a")).toBe(true);
    expect(rt.hasLet("c")).toBe(false);
    expect(rt.getLet("b")).toBe(2);
    rt.update(compile("<let c={5} />"));
    expect(rt.hasLet("a")).toBe(false);
    expect(rt.getLet("c")).toBe(5);
  });

  it("keeps the old value when a re-read brings the same fingerprint, without comparing the data", async () => {
    let answer: LoadResult = { ok: true, value: { rows: [1, 2, 3] }, fingerprint: "sha-1" };
    const rt = new CardRuntime(compile('<let d={load("a.json")} />'), { load: async () => answer });
    rt.load("a.json");
    await new Promise((r) => setTimeout(r, 0));
    const first = rt.load("a.json");
    const version = rt.version;
    // A new object with the same fingerprint: the same value, no redraw.
    answer = { ok: true, value: { rows: [1, 2, 3] }, fingerprint: "sha-1" };
    const stringify = JSON.stringify;
    let calls = 0;
    JSON.stringify = ((...args: Parameters<typeof stringify>) => (calls++, stringify(...args))) as typeof JSON.stringify;
    try {
      rt.reloadFiles();
      await new Promise((r) => setTimeout(r, 0));
    } finally {
      JSON.stringify = stringify;
    }
    expect(calls).toBe(0);
    expect(rt.load("a.json")).toBe(first);
    expect(rt.version).toBe(version);
    // A new fingerprint is new content.
    answer = { ok: true, value: { rows: [4] }, fingerprint: "sha-2" };
    rt.reloadFiles();
    await new Promise((r) => setTimeout(r, 0));
    expect(rt.load("a.json")).toEqual({ rows: [4] });
    expect(rt.version).toBeGreaterThan(version);
  });

  it("sends its fingerprint on a re-read and keeps the value when the answer is unchanged", async () => {
    const sent: (string | undefined)[] = [];
    let answer: LoadAnswer = { ok: true, value: { rows: [1, 2, 3] }, fingerprint: "sha-1" };
    const rt = new CardRuntime(compile('<let d={load("a.json")} />'), { load: async (_p, _raw, _tail, since) => (sent.push(since), answer) });
    rt.load("a.json");
    await new Promise((r) => setTimeout(r, 0));
    const first = rt.load("a.json");
    const version = rt.version;
    answer = { ok: true, unchanged: true, fingerprint: "sha-1" };
    rt.reloadFiles();
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toEqual([undefined, "sha-1"]);
    expect(rt.load("a.json")).toBe(first);
    expect(rt.version).toBe(version);
    // An unchanged answer that no longer matches the copy reads the file whole again.
    answer = { ok: true, unchanged: true, fingerprint: "sha-9" };
    rt.reloadFiles();
    await new Promise((r) => setTimeout(r, 0));
    answer = { ok: true, value: { rows: [7] }, fingerprint: "sha-9" };
    rt.load("a.json");
    await new Promise((r) => setTimeout(r, 0));
    expect(rt.load("a.json")).toEqual({ rows: [7] });
  });

  it("still compares values from a reader without fingerprints", async () => {
    let answer: LoadResult = { ok: true, value: { n: 1 } };
    const rt = new CardRuntime(compile('<let d={load("a.json")} />'), { load: async () => answer });
    rt.load("a.json");
    await new Promise((r) => setTimeout(r, 0));
    const first = rt.load("a.json");
    answer = { ok: true, value: { n: 1 } };
    rt.reloadFiles();
    await new Promise((r) => setTimeout(r, 0));
    expect(rt.load("a.json")).toBe(first);
    answer = { ok: true, value: "text" };
    rt.reloadFiles();
    await new Promise((r) => setTimeout(r, 0));
    expect(rt.load("a.json")).toBe("text");
  });
});
