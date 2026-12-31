// The slim catalog the card renderer and parser use: names, aliases, children
// kinds and coerced prop types, without docs or examples. The full catalog
// (core/catalog/index.ts) stays the single source; runtime-data.ts is generated
// from it and a test keeps the two equal.
import type { ChildrenKind } from "./spec";
import { DECODE, type CoercedType } from "./derive";
import { RUNTIME_ROWS } from "./runtime-data";

export interface RuntimeComponent {
  name: string;
  aliases: readonly string[];
  children: ChildrenKind;
  /** Only the props render.tsx coerces (numbers, booleans, lists). */
  props: Readonly<Record<string, { type: CoercedType }>>;
}

export const RUNTIME_CATALOG: readonly RuntimeComponent[] = RUNTIME_ROWS.map(([name, aliases, children, coerce]) => {
  const props: Record<string, { type: CoercedType }> = {};
  for (const part of coerce ? coerce.split(" ") : []) {
    const at = part.lastIndexOf(":");
    props[part.slice(0, at)] = { type: DECODE[part.slice(at + 1)] };
  }
  return { name, aliases, children, props };
});

const byTag = new Map<string, RuntimeComponent>();
const byLower = new Map<string, RuntimeComponent>();
for (const c of RUNTIME_CATALOG) byTag.set(c.name, c);
for (const c of RUNTIME_CATALOG) for (const a of c.aliases) if (!byTag.has(a)) byTag.set(a, c);
// Names win over aliases when two differ only by case; tests keep that from happening.
for (const [tag, c] of byTag) if (!byLower.has(tag.toLowerCase())) byLower.set(tag.toLowerCase(), c);

/** The component a tag names: exact name, alias, or either in any case (<panel>, <CODEBLOCK>). */
export function findComponent(name: string): RuntimeComponent | undefined {
  return byTag.get(name) ?? byLower.get(name.toLowerCase());
}

export const COMPONENT_NAMES: readonly string[] = RUNTIME_CATALOG.map((c) => c.name);
/** Every name and alias, names first. */
export const ALL_TAG_NAMES: readonly string[] = [...COMPONENT_NAMES, ...RUNTIME_CATALOG.flatMap((c) => c.aliases)];

/** Tags whose content is read verbatim by the parser. */
export const RAW_TAGS: ReadonlySet<string> = new Set(RUNTIME_CATALOG.filter((c) => c.children === "raw").flatMap((c) => [c.name, ...c.aliases]));
