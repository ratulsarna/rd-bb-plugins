import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { encodeQr, qrCapacity, qrLevel, qrPath, qrPenalty, qrProblems, qrVersion, readQr, type QrLevel, type QrMatrix } from "../core/qr";
import known from "./fixtures/qr-matrices.json";

const rows = (m: QrMatrix) => m.modules.map((r) => r.map((d) => (d ? "#" : ".")).join(""));
/** The same text the independent encoder was given: exactly n bytes. */
const filler = (n: number, seed: number) => Array.from({ length: n }, (_, k) => "abcdefghijklmnopqrstuvwxyz0123456789-_/"[(k * 7 + seed) % 39]).join("");

describe("the QR encoder", () => {
  it("draws the same matrix as an independent encoder", () => {
    expect(rows(encodeQr("https://example.com", "M", 3)!)).toEqual(known.hello);
  });

  it("matches it at every version and level, filled to the last byte", () => {
    for (const line of known.matrices) {
      const [, v, level, mask, n, sha] = /^(\d+)([LMQH])(\d) (\d+) (\w+)$/.exec(line)!;
      const m = encodeQr(filler(Number(n), Number(v)), level as QrLevel, Number(mask))!;
      expect(m.version, line).toBe(Number(v));
      expect(qrCapacity(level as QrLevel, Number(v)), line).toBe(Number(n));
      expect(createHash("sha256").update(rows(m).join("\n")).digest("hex").slice(0, 16), line).toBe(sha);
    }
  });

  it("holds what the standard says at version 40 and no more", () => {
    expect((["L", "M", "Q", "H"] as const).map((l) => qrCapacity(l))).toEqual([2953, 2331, 1663, 1273]);
    expect(encodeQr("a".repeat(2954), "L")).toBeNull();
    expect(qrVersion(17, "L")).toBe(1);
    expect(qrVersion(18, "L")).toBe(2);
  });

  it("counts UTF-8 bytes, not characters", () => {
    expect(encodeQr("é".repeat(14), "M")!.version).toBe(encodeQr("a".repeat(28), "M")!.version);
  });

  it("chooses the mask with the lowest penalty", () => {
    const best = encodeQr("https://example.com/setup")!;
    const all = Array.from({ length: 8 }, (_, k) => qrPenalty(encodeQr("https://example.com/setup", "M", k)!.modules));
    expect(all[best.mask]).toBe(Math.min(...all));
  });

  it("draws every dark module once, inside the quiet zone", () => {
    const m = encodeQr("https://example.com")!;
    const runs = [...qrPath(m).matchAll(/M(\d+) (\d+)h(\d+)/g)].map((x) => x.slice(1).map(Number));
    expect(runs.reduce((n, [, , w]) => n + w, 0)).toBe(m.modules.flat().filter(Boolean).length);
    expect(Math.min(...runs.flatMap(([x, y]) => [x, y]))).toBe(4);
  });
});

describe("what a QrCode may hold", () => {
  it("keeps the link exactly as given and names where it goes", () => {
    expect(readQr({ url: " https://example.com/a?b=1 " }).content).toEqual({ value: "https://example.com/a?b=1", kind: "link", host: "example.com", opens: true });
    expect(readQr({ url: "http://192.168.1.20:3000" }).content).toMatchObject({ host: "192.168.1.20:3000", opens: false });
    expect(readQr({ url: "mailto:hello@example.com" }).content).toMatchObject({ kind: "link", host: null, opens: false });
  });

  it("shows a look-alike host by its real name", () => {
    expect(readQr({ url: "https://exаmple.com" }).content?.host).toMatch(/^xn--/);
  });

  it.each(["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "data:text/html,<b>x</b>", "vbscript:x", "file:///etc/hosts", "blob:https://example.com/1", "intent://x", "java\nscript:alert(1)", "https://example.com/\u202Egnp.exe", "https://user:pw@example.com", "https://example.com@evil.test", "https:example.com", "https:///example.com", "https://", "example.com", "https://good.example\\@evil.example/", "https://good.example\\.evil.example", "https://example.com/a\u200bb", "https://example.com/a\u00adb", "https://example.com/\u3164", "localhost:3000", "http://localhost:3000", "http://127.0.0.1:3000/a"])("refuses %j as a link", (url) => {
    expect(readQr({ url }).content).toBeNull();
    expect(qrProblems({ url })).toHaveLength(1);
  });

  it("takes any words as text, which never opens", () => {
    expect(readQr({ text: "javascript:alert(1)" }).content).toEqual({ value: "javascript:alert(1)", kind: "text", host: null, opens: false });
    expect(readQr({ text: "Table 4\nLunch 👩‍🍳" }).content?.kind).toBe("text");
    expect(readQr({ text: "a\u202Eb" }).content).toBeNull();
  });

  it.each(["\u200b", "\u200d", "\u200c", "\u00ad", "\u2060", "\ufeff", "\u2028", "\u3164", "\u034f", "\ufe0f", "\u2800", "\u{e0041}", "\u{e0101}", "\u0007"])("refuses text that holds more than it shows: %j", (c) => {
    expect(readQr({ text: `pay${c}me` }).content).toBeNull();
    expect(qrProblems({ text: `pay${c}me` })[0]).toContain(`U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`);
  });

  it("keeps the joins that emoji and scripts are written with", () => {
    for (const text of ["👨‍👩‍👧‍👦 ❤️ 👍🏽 👩🏽‍🍳 1️⃣ 🇭🇷 🏳️‍🌈", "\u{1f3f4}\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}", "می‌خواهم", "क्‍ष", "Čaša, naïve, 東京, a\tb\r\nc"]) expect(readQr({ text }).content?.value, text).toBe(text);
    expect(readQr({ text: "👍\u200dx" }).content).toBeNull();
  });

  it("says what is missing or too long", () => {
    expect(qrProblems({})[0]).toMatch(/needs url/);
    expect(qrProblems({ text: "a".repeat(3000) })[0]).toMatch(/too long.*3,000 bytes.*2,331/);
    expect(qrProblems({ text: "ok" })).toEqual([]);
  });

  it("reads the level loosely", () => {
    expect([qrLevel("h"), qrLevel("quartile"), qrLevel(undefined), qrLevel("x")]).toEqual(["H", "Q", "M", "M"]);
  });
});
