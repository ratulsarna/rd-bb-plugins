import { describe, expect, it } from "vitest";
import { type SizeNode, chosenState, chosenTotal, drawable, fitLabel, normalizeSizes, readBytes, squarify, through, toggleChosen, trailTo } from "../core/treemap";

const names = (n: SizeNode | null | undefined) => n?.children.map((c) => `${c.name} ${c.size}`);

describe("Treemap input", () => {
  it("reads nested sizes, and says what a folder holds beyond its entries", () => {
    const m = normalizeSizes({ name: "app", children: [{ name: "a", size: 10 }, { name: "b", size: 100, children: [{ name: "x", size: 60 }] }] });
    expect(m.root!.size).toBe(110);
    expect(names(m.root)).toEqual(["b 100", "a 10"]);
    expect(names(m.root!.children[0])).toEqual(["x 60", "everything else 40"]);
  });

  it("reads path rows, pairs and a map, and folds a shared prefix", () => {
    const m = normalizeSizes([{ path: "repo/src/a.ts", size: 3 }, { path: "repo/src/lib/b.ts", size: 5 }]);
    expect(m.root!.name).toBe("repo/src");
    expect(m.root!.children.map((c) => c.path)).toEqual(["repo/src/lib", "repo/src/a.ts"]);
    expect(names(normalizeSizes([["a", 1], ["b", 2]]).root)).toEqual(["b 2", "a 1"]);
    expect(names(normalizeSizes({ "x/a": 1, "y/b": 2 }).root)).toEqual(["y 2", "x 1"]);
  });

  it("reads du -k and du -h, whole paths kept", () => {
    const k = normalizeSizes("4\t/var/a/x\n16\t/var/a\n8\t/var/b\ndu: /var/c: Permission denied\n24\t/var");
    expect(k.root!.size).toBe(24 * 1024);
    expect(k.root!.children.map((c) => c.path)).toEqual(["/var/a", "/var/b"]);
    const h = normalizeSizes("1.5G\t./Movies\n 300M\t./My Documents\n1.8G\t.");
    expect(h.root!.children.map((c) => c.path)).toEqual(["Movies", "My Documents"]);
    expect(readBytes("1.5G")).toBe(1.5e9);
    expect(readBytes("12 MiB")).toBe(12 * 1024 ** 2);
    expect(readBytes("12 apples")).toBeNull();
    expect(normalizeSizes("hello there").problems[0]).toMatch(/line 1 is not du output/);
  });

  it("reads a decimal comma, as du -h prints in many places, apart from grouped thousands", () => {
    expect(readBytes("1,5G")).toBe(1.5e9);
    expect(readBytes("0,500 MB")).toBe(500_000);
    expect(readBytes("1,25K")).toBe(1250);
    expect(readBytes("1,234,567")).toBe(1_234_567);
    expect(readBytes("1,234 KB")).toBe(1_234_000);
    expect(readBytes("1,2,3")).toBeNull();
    expect(names(normalizeSizes("1,5G\t./Movies\n300M\t./Music\n1,8G\t.").root)).toEqual(["Movies 1500000000", "Music 300000000"]);
  });

  it("keeps items that share a name, at the top and inside a folder", () => {
    const twin = (size: number) => ({ name: "lib", children: [{ name: "x", size }] });
    const top = normalizeSizes([twin(10), twin(5), { name: "lib", size: 2 }]);
    expect(top.root!.size).toBe(17);
    expect(names(top.root)).toEqual(["lib 10", "lib (2) 5", "lib (3) 2"]);
    expect(names(normalizeSizes({ name: "app", children: [twin(10), twin(5)] }).root)).toEqual(["lib 10", "lib (2) 5"]);
  });

  it("reads an esbuild metafile by the bytes that reach the output", () => {
    const m = normalizeSizes({
      inputs: { "src/a.ts": { bytes: 900 } },
      outputs: { "dist/a.js": { bytes: 700, inputs: { "src/a.ts": { bytesInOutput: 200 }, "../node_modules/zod/index.js": { bytesInOutput: 400 } } }, "dist/a.js.map": { bytes: 9000, inputs: {} } },
    });
    expect(m.root!.size).toBe(700);
    expect(names(m.root)).toEqual(["node_modules 400", "src 200", "everything else 100"]);
  });

  it("knows categories and changes apart, and says what has no size", () => {
    expect(normalizeSizes([{ path: "a", size: 5, group: "code" }, { path: "b", size: 9, group: "media" }]).groups).toEqual(["media", "code"]);
    const c = normalizeSizes([{ path: "d/a", size: 5, before: 2 }, { path: "d/b", size: 9, change: -1 }, { path: "e", size: 1 }]);
    expect(c.changes).toBe(true);
    expect(c.root!.children[0].change).toBe(2);
    expect(normalizeSizes([{ path: "a", size: "big" }, { path: "b", size: 1 }]).problems[0]).toBe('"a" has no size');
    expect(normalizeSizes(undefined).problems).toEqual(["there are no sizes yet"]);
  });

  it("keeps prototype names as plain names", () => {
    expect(normalizeSizes([{ path: "__proto__/x", size: 3 }, { path: "constructor", size: 1 }]).root!.children.map((c) => c.name)).toEqual(["__proto__", "constructor"]);
  });
});

describe("Treemap layout", () => {
  const node = (size: number): SizeNode => ({ name: String(size), path: String(size), size, children: [] });
  it("gives each box its share of the area, inside the frame", () => {
    const boxes = squarify([6, 6, 4, 3, 2, 2, 1].map(node), 0, 0, 600, 400);
    expect(boxes).toHaveLength(7);
    for (const b of boxes) {
      expect(b.w * b.h).toBeCloseTo((b.node.size / 24) * 240_000, 0);
      expect(b.x + b.w).toBeLessThanOrEqual(600.001);
      expect(b.y + b.h).toBeLessThanOrEqual(400.001);
      expect(Math.max(b.w / b.h, b.h / b.w)).toBeLessThan(3);
    }
  });

  it("puts many small entries in one box and stays fast with 50,000 rows", () => {
    const rows = Array.from({ length: 50_000 }, (_, k) => ({ path: `d${k % 50}/f${k}`, size: k + 1 }));
    const t0 = performance.now();
    const m = normalizeSizes(rows);
    const shown = drawable(m.root!.children[0], 240_000, 400, 60);
    expect(performance.now() - t0).toBeLessThan(3000);
    expect(shown.length).toBeLessThanOrEqual(61);
    expect(shown[shown.length - 1].name).toMatch(/smaller$/);
    expect(shown.reduce((s, n) => s + n.size, 0)).toBe(m.root!.children[0].size);
  });

  it("breaks a label only at separators, or leaves it out", () => {
    const w = (s: string) => s.length;
    expect(fitLabel("toolbar.tsx", 20, 1, w)).toEqual(["toolbar.tsx"]);
    expect(fitLabel("payment-provider.ts", 12, 2, w)).toEqual(["payment-", "provider.ts"]);
    expect(fitLabel("internationalization", 12, 4, w)).toBeNull();
    expect(fitLabel("a-b-c-d-e-f-g-h-i-j-k-l", 12, 1, w)).toBeNull();
  });

  it("passes through folders that hold one folder and nothing else", () => {
    const root = normalizeSizes([{ path: "a/b/c/x", size: 1 }, { path: "a/b/c/y", size: 1 }, { path: "z/only", size: 1 }]).root!;
    expect(through(root.children[0])).toMatchObject({ name: "a/b/c", node: { path: "a/b/c" } });
    expect(through(root.children[1]).name).toBe("z");
  });

  it("finds its way back when the data changes under a zoomed folder", () => {
    const root = normalizeSizes([{ path: "a/b/c", size: 1 }, { path: "x", size: 1 }]).root!;
    expect(trailTo(root, "a/b").map((n) => n.path)).toEqual(["", "a", "a/b"]);
    expect(trailTo(root, "gone/away").map((n) => n.path)).toEqual([""]);
  });
});

describe("Treemap choosing", () => {
  const root = normalizeSizes([{ path: "a/x", size: 10 }, { path: "a/y", size: 5 }, { path: "b", size: 3 }]).root!;
  it("never counts a file twice", () => {
    let c = toggleChosen([], "a/x");
    c = toggleChosen(c, "b");
    expect(chosenTotal(root, c).size).toBe(13);
    expect(chosenState(c, "a")).toBe("some");
    c = toggleChosen(c, "a");
    expect(c).toEqual(["b", "a"]);
    expect(chosenState(c, "a/x")).toBe("inside");
    expect(toggleChosen(c, "a/x")).toEqual(c);
    expect(chosenTotal(root, c).size).toBe(18);
    expect(chosenTotal(root, ["gone"]).paths).toEqual([]);
  });
});
