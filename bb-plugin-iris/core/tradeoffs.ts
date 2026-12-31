// Tradeoffs: a few options compared in words, one facet per row: why it works, its risks, the
// effort, how easily it can be undone and when it would be the better choice. No scores (that is
// Decision). A facet some options answer and others don't shows as a gap, not as a blank.

import { type Obj, field, isObj, lines, textOf } from "./proof";

export const FACETS = ["why", "risks", "effort", "undo", "when"] as const;
export type Facet = (typeof FACETS)[number];
export const FACET_LABEL: Record<Facet, string> = { why: "Why it works", risks: "Risks", effort: "Effort", undo: "Undoing it", when: "Better when" };

export interface Option {
  name: string;
  /** What a bound state holds when it is picked. */
  value: unknown;
  detail?: string;
  recommended: boolean;
  facets: Record<Facet, string[]>;
}

export interface TradeoffsModel {
  options: Option[];
  /** Facets at least one option fills, in reading order. */
  facets: Facet[];
  problems: string[];
}

/** Most options compared side by side; more belongs in Proposals. */
export const MAX_OPTIONS = 5;

const KEYS: Record<Facet, string[]> = {
  why: ["why", "works", "pros", "whyItWorks", "benefits", "strengths", "for", "upside", "upsides"],
  risks: ["risks", "risk", "cons", "against", "downsides", "downside", "weaknesses", "drawbacks"],
  effort: ["effort", "cost", "work", "complexity", "estimate"],
  undo: ["undo", "reversibility", "reversible", "rollback", "wayBack", "exit"],
  when: ["when", "betterWhen", "bestWhen", "chooseWhen", "chooseIf", "bestFor", "pickIf"],
};
const YES = /^(true|yes|recommended|1)$/i;

function facetOf(o: Obj, f: Facet): string[] {
  const v = field(o, ...KEYS[f]);
  if (f === "undo" && typeof v === "boolean") return [v ? "Easy to undo" : "Hard to undo"];
  return lines(v);
}

export function normalizeTradeoffs(v: unknown, recommend?: unknown): TradeoffsModel {
  const problems: string[] = [];
  const list = Array.isArray(v) ? v : isObj(v) ? (Array.isArray(v.options) ? v.options : Object.entries(v).map(([name, x]) => (isObj(x) ? { name, ...x } : { name, why: x }))) : undefined;
  if (!list) {
    if (v != null) problems.push("options takes a list of {name, why, risks, effort, undo, when, recommended?}");
    return { options: [], facets: [], problems };
  }
  const pick = textOf(recommend)?.toLowerCase();
  const options: Option[] = [];
  list.forEach((row, k) => {
    const o: Obj = isObj(row) ? row : { name: row };
    const name = textOf(field(o, "name", "title", "option", "label"));
    if (!name) {
      problems.push(`option ${k + 1} has no name`);
      return;
    }
    const value = field(o, "value", "id") ?? name;
    const said = field(o, "recommended", "recommend", "pick", "best");
    const detail = textOf(field(o, "detail", "summary", "description", "what"));
    options.push({
      name,
      value,
      ...(detail ? { detail } : {}),
      recommended: pick !== undefined ? pick === name.toLowerCase() || pick === textOf(value)?.toLowerCase() : said === true || YES.test(textOf(said) ?? ""),
      facets: Object.fromEntries(FACETS.map((f) => [f, facetOf(o, f)])) as Record<Facet, string[]>,
    });
  });
  if (options.length === 1) problems.push("one option is nothing to compare: give two to five");
  if (options.length > MAX_OPTIONS) problems.push(`compares ${options.length} options: give two to ${MAX_OPTIONS}, or use Proposals to choose among many`);
  const marked = options.filter((o) => o.recommended);
  if (marked.length > 1) problems.push(`recommends ${marked.length} options (${marked.map((o) => o.name).join(", ")}): recommend one`);
  if (pick !== undefined && !marked.length) problems.push(`recommend="${textOf(recommend)}" names no option`);
  const values = options.map((o) => textOf(o.value) ?? JSON.stringify(o.value));
  const twice = values.find((x, k) => values.indexOf(x) !== k);
  if (twice !== undefined) problems.push(`two options answer "${twice}": give each its own name or value`);
  return { options, facets: FACETS.filter((f) => options.some((o) => o.facets[f].length)), problems };
}

/** How many options sit side by side at a width: all of them when each gets a readable column, else rows that stay even. */
export function columnsFor(count: number, width: number, min = 200, gap = 12): number {
  const fit = Math.max(1, Math.floor((width + gap) / (min + gap)));
  if (count <= fit) return Math.max(1, count);
  // Four as two and two, rather than three and one.
  return count === 4 && fit === 3 ? 2 : fit;
}
