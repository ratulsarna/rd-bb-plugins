// Modified for Ratul's Iris fork. See NOTICE.
// Iris's own UI must never wait on the full Lucide set (a 450 KB chunk): every
// icon named in code under app.tsx, ui/ and chunks/ ships in CORE.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { icons } from "lucide";
import { describe, expect, it } from "vitest";
import { iconKey } from "../ui/icon-names";

const ROOT = join(__dirname, "..");

function files(path: string): string[] {
  const full = join(ROOT, path);
  if (statSync(full).isFile()) return /\.tsx?$/.test(path) ? [path] : [];
  return readdirSync(full).flatMap((name) => (name === "node_modules" ? [] : files(join(path, name))));
}

const ICONS_SRC = readFileSync(join(ROOT, "ui/icons.tsx"), "utf8");
const block = (start: string, end: string) => {
  const at = ICONS_SRC.indexOf(start);
  return ICONS_SRC.slice(at + start.length, ICONS_SRC.indexOf(end, at));
};
const names = (text: string) => [...text.matchAll(/\b([A-Z]\w*)\b/g)].map((m) => m[1]).filter((n) => n !== "IconNode");
const CORE = names(block("const CORE: Record<string, IconNode> = {", "};"));
const IMPORTED = names(block("import {\n", '} from "lucide";'));

/** Icon names written as literals: <Glyph name="x">, name={a ? "x" : "y"}, icon="x", icon: "x". */
function literalIcons(source: string): string[] {
  const out: string[] = [];
  const quoted = (expr: string) => [...expr.matchAll(/"([a-z][a-z0-9-]*)"/g)].map((m) => m[1]);
  for (const m of source.matchAll(/<(?:Glyph|LucideIcon|Icon)\b[^>]*?\bname=(?:"([^"]+)"|\{([^}]*)\})/g)) out.push(...(m[1] ? [m[1]] : quoted(m[2])));
  for (const m of source.matchAll(/\bicon(?:=|:\s*)(?:"([a-z][a-z0-9-]*)"|\{([^}]*)\})/g)) out.push(...(m[1] ? [m[1]] : quoted(m[2] ?? "")));
  return out;
}

describe("core icons", () => {
  it("imports exactly the icons CORE lists, each once", () => {
    expect(new Set(CORE).size).toBe(CORE.length);
    expect([...IMPORTED].sort()).toEqual([...CORE].sort());
    for (const n of CORE) expect(icons, n).toHaveProperty(n);
  });

  it("covers every icon Iris's own UI and chunks name in code", () => {
    const core = new Set(CORE);
    const missing: string[] = [];
    for (const file of ["app.tsx", "ui", "chunks"].flatMap(files)) {
      for (const name of literalIcons(readFileSync(join(ROOT, file), "utf8"))) {
        const key = iconKey(name);
        // Other quoted words inside an icon={...} expression (a mode, a kind) are not icons.
        if (!(key in icons)) continue;
        if (!core.has(key)) missing.push(`${file}: ${name}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("finds icons in the shapes the scan reads", () => {
    expect(literalIcons('<Glyph name="bell-ring" size={12} /> <Glyph name={open ? "chevron-up" : "chevron-down"} /> icon="rocket" { icon: "bot" }')).toEqual(["bell-ring", "chevron-up", "chevron-down", "rocket", "bot"]);
  });
});
