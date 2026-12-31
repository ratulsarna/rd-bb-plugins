// The slim runtime catalog the renderer and parser bundle is generated from the
// full catalog. These keep the two equal and the lookup right.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_TAG_NAMES as FULL_TAGS, CATALOG, COMPONENT_NAMES as FULL_NAMES, RAW_TAGS as FULL_RAW, findComponent as findFull } from "../core/catalog";
import { deriveRuntimeRows, renderRuntimeData } from "../core/catalog/derive";
import { ALL_TAG_NAMES, COMPONENT_NAMES, RAW_TAGS, RUNTIME_CATALOG, findComponent } from "../core/catalog/runtime";
import { RUNTIME_ROWS } from "../core/catalog/runtime-data";

const ROOT = join(__dirname, "..");

describe("runtime catalog", () => {
  it("is exactly what the full catalog derives (run node scripts/build-chunks.mjs when this fails)", () => {
    expect(RUNTIME_ROWS).toEqual(deriveRuntimeRows(CATALOG));
    expect(readFileSync(join(ROOT, "core/catalog/runtime-data.ts"), "utf8")).toBe(renderRuntimeData(deriveRuntimeRows(CATALOG)));
  });

  it("agrees with the full catalog on names, tags, raw tags and coerced props", () => {
    expect(COMPONENT_NAMES).toEqual(FULL_NAMES);
    expect(ALL_TAG_NAMES).toEqual(FULL_TAGS);
    expect([...RAW_TAGS].sort()).toEqual([...FULL_RAW].sort());
    for (const c of CATALOG) {
      const r = findComponent(c.name)!;
      expect(r.children).toBe(c.children);
      for (const [k, p] of Object.entries(c.props)) {
        if (p.type === "number" || p.type === "boolean" || p.type === "list") expect(r.props[k], `${c.name}.${k}`).toEqual({ type: p.type });
        else expect(r.props[k], `${c.name}.${k}`).toBeUndefined();
      }
    }
  });

  it("resolves every lowercase spelling to one component, names before aliases", () => {
    const names = new Map<string, string>();
    const aliases = new Map<string, string>();
    for (const c of RUNTIME_CATALOG) {
      expect(names.get(c.name.toLowerCase()) ?? c.name, `two names spell ${c.name}`).toBe(c.name);
      names.set(c.name.toLowerCase(), c.name);
    }
    for (const c of RUNTIME_CATALOG) {
      for (const a of c.aliases) {
        expect(aliases.get(a.toLowerCase()) ?? c.name, `two aliases spell ${a}`).toBe(c.name);
        aliases.set(a.toLowerCase(), c.name);
      }
    }
    // An alias that differs from a name only by case (Annotate's "Markup", the MarkUp component) works
    // exactly; in any other case the name wins.
    for (const [lower, name] of names) expect(findComponent(lower)?.name).toBe(name);
    for (const [lower, name] of aliases) if (!names.has(lower)) expect(findComponent(lower)?.name).toBe(name);
    expect(findComponent("Markup")?.name).toBe("Annotate");
    expect(findComponent("MarkUp")?.name).toBe("MarkUp");
    expect(findComponent("markup")?.name).toBe("MarkUp");
  });

  it("finds a component by name, alias, or either in any case", () => {
    expect(findComponent("Card")?.name).toBe("Card");
    expect(findComponent("Panel")?.name).toBe("Card");
    expect(findComponent("card")?.name).toBe("Card");
    // Aliases in another case used to miss: the fallback compared only component names.
    expect(findComponent("panel")?.name).toBe("Card");
    expect(findComponent("CODEBLOCK")?.name).toBe("Code");
    expect(findComponent("traceback")?.name).toBe("StackTrace");
    expect(findComponent("Nope")).toBeUndefined();
    expect(findFull("panel")?.name).toBe("Card");
    // The full lookup still hands back the full spec, docs included.
    expect(findFull("panel")?.summary).toBe(CATALOG.find((c) => c.name === "Card")?.summary);
  });

  it("stays slim: no docs, examples or summaries", () => {
    const text = readFileSync(join(ROOT, "core/catalog/runtime-data.ts"), "utf8");
    expect(text.length).toBeLessThan(16_000);
    expect(text).not.toContain(CATALOG[0].summary);
    for (const f of ["runtime.ts", "runtime-data.ts", "derive.ts"]) {
      const src = readFileSync(join(ROOT, "core/catalog", f), "utf8");
      // Only types may come from the full catalog's modules.
      for (const m of src.matchAll(/^import\s+(?!type\b)[^;]*from\s+"([^"]+)"/gm)) expect(["./derive", "./runtime-data"], `${f} imports ${m[1]}`).toContain(m[1]);
    }
  });
});
