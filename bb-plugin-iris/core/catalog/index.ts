// The full catalog: docs, examples and props for the validator, the agent's
// prompt, iris_docs and the gallery. The card renderer and parser bundle the
// slim ./runtime instead, generated from this.
import type { ComponentSpec } from "./spec";
import { CATALOG } from "./all";
import { findComponent as findRuntime } from "./runtime";

export * from "./spec";
export { CATALOG };

const byName = new Map<string, ComponentSpec>();
const byAlias = new Map<string, ComponentSpec>();
for (const c of CATALOG) {
  if (byName.has(c.name)) throw new Error(`Duplicate component ${c.name}`);
  byName.set(c.name, c);
}
for (const c of CATALOG) {
  for (const a of c.aliases ?? []) {
    if (byName.has(a) || byAlias.has(a)) throw new Error(`Alias ${a} of ${c.name} is taken`);
    byAlias.set(a, c);
  }
}

/**
 * The component a tag names: exact name, alias, or either in any case. The lookup
 * itself lives in ./runtime (the slim catalog the renderer bundles); this returns
 * the full spec with docs. The UI imports findComponent from ./runtime instead.
 */
export function findComponent(name: string): ComponentSpec | undefined {
  const hit = byName.get(name) ?? byAlias.get(name);
  if (hit) return hit;
  const r = findRuntime(name);
  return r ? byName.get(r.name) : undefined;
}

export const COMPONENT_NAMES = CATALOG.map((c) => c.name);
export const ALL_TAG_NAMES = [...byName.keys(), ...byAlias.keys()];

/** Tags whose content is read verbatim by the parser. */
export const RAW_TAGS = new Set(CATALOG.filter((c) => c.children === "raw").flatMap((c) => [c.name, ...(c.aliases ?? [])]));
