// The kit's runtime half (names, modules, import checks) is split from its docs
// so the frame runtime, the compiler chunk and the main bundle don't carry them.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KIT, KIT_EXPORTS as DOC_EXPORTS, KIT_HELPERS } from "../core/react-kit";
import { KIT_COMPONENTS, KIT_EXPORTS, KIT_HELPER_NAMES, isReactApp, missingKitImports } from "../core/react-kit-meta";

const ROOT = join(__dirname, "..");

describe("react kit metadata", () => {
  it("lists exactly the components and helpers the docs describe", () => {
    expect([...KIT_COMPONENTS]).toEqual(KIT.map((k) => k.name));
    expect([...KIT_HELPER_NAMES]).toEqual(Object.keys(KIT_HELPERS));
    expect(DOC_EXPORTS).toBe(KIT_EXPORTS);
  });

  it("is what runtime code imports, never the docs", () => {
    for (const f of ["chunks/react-app.ts", "chunks/react-frame/runtime.tsx", "ui/app-frame.tsx", "ui/gallery.tsx"]) {
      expect(readFileSync(join(ROOT, f), "utf8"), f).not.toMatch(/from "[./]*\/?core\/react-kit"/);
    }
    expect(readFileSync(join(ROOT, "core/react-kit-meta.ts"), "utf8")).not.toMatch(/^import\s/m);
  });

  it("still flags a kit component drawn without an import", () => {
    expect(missingKitImports('jsx.call(void 0, Card, {})')).toEqual([expect.objectContaining({ message: expect.stringContaining("<Card> is used but not imported") })]);
    expect(missingKitImports('jsx.call(void 0, Widget, {})')).toEqual([]);
  });

  it("tells iris-react modules from markup in linear time", () => {
    expect(isReactApp('import { Card } from "iris";\n<Card />')).toBe(true);
    expect(isReactApp('<Card title="Hi" />')).toBe(false);
    const t0 = performance.now();
    expect(isReactApp("import \n".repeat(6000))).toBe(false);
    expect(performance.now() - t0).toBeLessThan(100);
  });
});
