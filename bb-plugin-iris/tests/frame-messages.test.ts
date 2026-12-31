import { describe, expect, it } from "vitest";
import { pageAction, pageImages, pageStorage } from "../ui/frame-messages";

describe("page action messages", () => {
  it("passes one string argument for insert, copy and openUrl", () => {
    expect(pageAction({ kind: "insert", args: ["hi"] })).toEqual({ kind: "insert", text: "hi" });
    expect(pageAction({ kind: "copy", args: ["x", "ignored"] })).toEqual({ kind: "copy", text: "x" });
    expect(pageAction({ kind: "openUrl", args: ["https://example.com"] })).toEqual({ kind: "openUrl", text: "https://example.com" });
  });

  it("drops other kinds, other shapes and oversized text", () => {
    for (const bad of [null, "insert", 42, [], { kind: "send", args: ["x"] }, { kind: "setState", args: ["a", 1] }, { kind: "insert" }, { kind: "insert", args: "x" }, { kind: "insert", args: [{ toString: () => "x" }] }, { kind: "insert", args: [""] }]) {
      expect(pageAction(bad), JSON.stringify(bad)).toBeNull();
    }
    expect(pageAction({ kind: "copy", args: ["a".repeat(20_001)] })).toBeNull();
    expect(pageAction({ kind: "copy", args: ["a".repeat(20_000)] })).not.toBeNull();
    expect(pageAction({ kind: "openUrl", args: [`https://e.com/${"a".repeat(2100)}`] })).toBeNull();
  });
});

describe("page storage messages", () => {
  it("keeps a plain object of strings", () => {
    expect(pageStorage({ a: "1", b: "two" })).toEqual({ a: "1", b: "two" });
    expect(pageStorage({})).toEqual({});
  });

  it("drops non-strings, arrays, cycles and oversized snapshots without throwing", () => {
    const cyclic: Record<string, unknown> = { a: "1" };
    cyclic.self = cyclic;
    for (const bad of [null, "x", [], ["a"], { a: 1 }, { a: { b: "c" } }, cyclic]) expect(pageStorage(bad)).toBeNull();
    expect(pageStorage({ big: "x".repeat(200_000) })).toBeNull();
    expect(pageStorage(Object.fromEntries(Array.from({ length: 1001 }, (_, k) => [`k${k}`, ""])))).toBeNull();
  });
});

describe("page image messages", () => {
  const png = "data:image/png;base64,AAAA";
  it("passes the page's own pictures and which one was clicked", () => {
    expect(pageImages({ index: 1, images: [{ src: png, alt: "One" }, { src: png }] })).toEqual({ index: 1, images: [{ src: png, alt: "One" }, { src: png, alt: "" }] });
  });

  it("drops addresses to load, other shapes and oversized lists", () => {
    const over = Array.from({ length: 61 }, () => ({ src: png }));
    for (const bad of [null, {}, { index: 0, images: [] }, { index: 1, images: [{ src: png }] }, { index: 0.5, images: [{ src: png }] }, { index: 0, images: [{ src: "https://e.com/x.png" }] }, { index: 0, images: [{ src: "data:text/html,x" }] }, { index: 0, images: [null] }, { index: 0, images: over }]) {
      expect(pageImages(bad), JSON.stringify(bad)?.slice(0, 80)).toBeNull();
    }
  });
});
