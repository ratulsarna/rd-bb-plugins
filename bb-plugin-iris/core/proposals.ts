// Proposals: an agent recommends some of N items and the person chooses. Each item has a
// title and detail, and may carry evidence, risk, effort, impact, a group and a recommendation.
// The answer is { picks: [ids], notes: { id: text }, note }: what to do, a note per item, and
// one note for the whole set. Without a picker or a bind it is a read-only ranked list.

import type { Node } from "./ast";

export type Level = "low" | "medium" | "high";

export interface ProposalItem {
  id: string;
  title: string;
  detail?: string;
  /** Markdown lines that back the item up: files, numbers, quotes. */
  evidence: string[];
  /** A level ("low", "high") when the agent gave one word, else null. */
  riskLevel: Level | null;
  /** Risk as written when it is more than a level ("Touches the login flow"). */
  riskText?: string;
  effort?: string;
  impact?: string;
  group?: string;
  recommended: boolean;
}

export interface ProposalGroup {
  name: string | null;
  items: ProposalItem[];
}

export interface ProposalsAnswer {
  picks: string[];
  notes: Record<string, string>;
  note: string;
}

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : undefined);
const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

const LEVELS: [Level, RegExp][] = [
  ["low", /^(low|lo|l|s|small|xs|minor|tiny|none|minimal|easy)$/],
  ["medium", /^(medium|med|mid|m|moderate|some)$/],
  ["high", /^(high|hi|h|xl|large|major|big|hard|critical|severe)$/],
];

/** A one-word level, or null when the text says more than that. */
export function readLevel(v: unknown): Level | null {
  const t = text(v)?.toLowerCase();
  if (!t) return null;
  for (const [level, re] of LEVELS) if (re.test(t)) return level;
  return null;
}

/** "S" stays "S", "low" reads "Low": short words get a capital, longer text stays as written. */
function measure(v: unknown): string | undefined {
  const t = text(v);
  if (!t) return undefined;
  return t.length <= 12 ? t[0].toUpperCase() + t.slice(1) : t;
}

function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "item"
  );
}

function evidenceOf(v: unknown): string[] {
  if (v == null) return [];
  const list = Array.isArray(v) ? v : [v];
  return list.flatMap((x) => {
    const r = record(x);
    if (r) {
      const label = text(r.label ?? r.title ?? r.text);
      const href = text(r.href ?? r.url ?? r.path ?? r.file);
      if (label && href) return [`[${label.replace(/[[\]]/g, "")}](${href})`];
      return label ?? href ? [(label ?? href)!] : [];
    }
    const t = text(x);
    return t ? [t] : [];
  });
}

/** Items as the agent wrote them (objects or plain strings), with ids filled in and problems named. */
export function normalizeProposals(raw: unknown): { items: ProposalItem[]; problems: string[] } {
  const problems: string[] = [];
  if (raw != null && !Array.isArray(raw)) problems.push("items needs a list of {id, title, detail}");
  const list = Array.isArray(raw) ? raw : [];
  // Ids the agent gave are reserved first, so an id made from a title never takes one of them.
  const givenIds = new Set(list.map((x) => text(record(x)?.id ?? record(x)?.value)).filter((x): x is string => !!x));
  const used = new Set<string>();
  const items: ProposalItem[] = [];
  list.forEach((x, k) => {
    const r = record(x);
    const title = text(r ? (r.title ?? r.label ?? r.name) : x);
    if (!title) {
      problems.push(`item ${k + 1} needs a title`);
      return;
    }
    const given = text(r?.id ?? r?.value);
    const base = given ?? slug(title);
    let id = base;
    if (used.has(id) || (!given && givenIds.has(id))) {
      if (given) problems.push(`item ${k + 1} repeats the id "${id}"; ids must be unique`);
      for (let n = 2; used.has(id) || givenIds.has(id); n++) id = `${base}-${n}`;
    }
    used.add(id);
    const riskRaw = r?.risk;
    const riskLevel = readLevel(riskRaw);
    items.push({
      id,
      title,
      detail: text(r?.detail ?? r?.description ?? r?.why),
      evidence: evidenceOf(r?.evidence),
      riskLevel,
      riskText: riskLevel ? undefined : text(riskRaw),
      effort: measure(r?.effort),
      impact: measure(r?.impact),
      group: text(r?.group),
      recommended: r?.recommended === true || r?.recommended === "true",
    });
  });
  return { items, problems };
}

/** Groups in the order they first appear; items without a group come first, unheaded. */
export function groupProposals(items: ProposalItem[]): ProposalGroup[] {
  const groups: ProposalGroup[] = [];
  const byName = new Map<string | null, ProposalGroup>();
  for (const item of items) {
    const name = item.group ?? null;
    let g = byName.get(name);
    if (!g) {
      g = { name, items: [] };
      byName.set(name, g);
      if (name === null) groups.unshift(g);
      else groups.push(g);
    }
    g.items.push(item);
  }
  return groups;
}

/** Items in the order they show on screen, which is the order the number keys follow. */
export function displayOrder(items: ProposalItem[]): ProposalItem[] {
  return groupProposals(items).flatMap((g) => g.items);
}

/** A state value read as an answer, keeping only picks and notes for items that exist. */
export function readAnswer(v: unknown, items: ProposalItem[]): ProposalsAnswer {
  const ids = new Set(items.map((i) => i.id));
  const r = record(v);
  const rawPicks = Array.isArray(v) ? v : Array.isArray(r?.picks) ? (r!.picks as unknown[]) : [];
  const picks: string[] = [];
  for (const p of rawPicks) {
    const id = text(p);
    if (id && ids.has(id) && !picks.includes(id)) picks.push(id);
  }
  const notes: Record<string, string> = {};
  const rawNotes = record(r?.notes);
  if (rawNotes) for (const [id, t] of Object.entries(rawNotes)) if (ids.has(id) && typeof t === "string" && t) notes[id] = t;
  return { picks, notes, note: typeof r?.note === "string" ? r.note : "" };
}

/** Whether a state value already has the answer's shape, so a card writes it once and no more. */
export function isAnswerShape(v: unknown): boolean {
  const r = record(v);
  return !!r && Array.isArray(r.picks) && !!record(r.notes) && typeof r.note === "string";
}

/** Picks kept in the order the items show, so the answer reads like the list. */
export function orderPicks(picks: string[], items: ProposalItem[]): string[] {
  const set = new Set(picks);
  return displayOrder(items)
    .map((i) => i.id)
    .filter((id) => set.has(id));
}

export function togglePick(a: ProposalsAnswer, id: string, items: ProposalItem[]): ProposalsAnswer {
  const picks = a.picks.includes(id) ? a.picks.filter((p) => p !== id) : orderPicks([...a.picks, id], items);
  return { ...a, picks };
}

export function setPicks(a: ProposalsAnswer, ids: string[], items: ProposalItem[]): ProposalsAnswer {
  return { ...a, picks: orderPicks(ids, items) };
}

export function setItemNote(a: ProposalsAnswer, id: string, note: string): ProposalsAnswer {
  const notes = { ...a.notes };
  if (note) notes[id] = note;
  else delete notes[id];
  return { ...a, notes };
}

/** The answer as sent: notes trimmed, empty ones dropped. */
export function finalAnswer(a: ProposalsAnswer, items: ProposalItem[]): ProposalsAnswer {
  const ids = new Set(items.map((i) => i.id));
  const notes: Record<string, string> = {};
  for (const [id, t] of Object.entries(a.notes)) if (ids.has(id) && t.trim()) notes[id] = t.trim();
  return { picks: orderPicks(a.picks, items), notes, note: a.note.trim() };
}

/** Which quick pick the current picks match, so its button shows as on. */
export function quickPickState(picks: string[], items: ProposalItem[]): "recommended" | "all" | "none" | null {
  if (!picks.length) return "none";
  if (picks.length === items.length) return "all";
  const rec = items.filter((i) => i.recommended).map((i) => i.id);
  if (rec.length && rec.length === picks.length && rec.every((id) => picks.includes(id))) return "recommended";
  return null;
}

/** The submit button's words: "Build 3", "Send note" with only a note, null when there is nothing to send. */
export function submitLabel(action: string, a: ProposalsAnswer): string | null {
  if (a.picks.length) return `${action} ${a.picks.length}`;
  return a.note.trim() || Object.values(a.notes).some((t) => t.trim()) ? "Send note" : null;
}

/** The number key (1 to 9) a keydown names, as a zero-based index, or null. */
export function digitIndex(key: string): number | null {
  return /^[1-9]$/.test(key) ? Number(key) - 1 : null;
}

const SUBMIT_NAMES = new Set(["Submit", "Send", "Answer"]);

/** Whether the card already has a plain <Submit> that sends every input (then Proposals brings no button of its own). */
export function hasPlainSubmit(nodes: Node[]): boolean {
  return nodes.some((n) => n.kind === "element" && ((SUBMIT_NAMES.has(n.name) && !n.attrs.some((a) => a.name === "value")) || hasPlainSubmit(n.children)));
}

/** The state a card's picks live in: its bind, or "proposals" when a plain <Submit> sends the picker's states. */
export function stateName(bind: string | undefined, plainSubmit: boolean): string | undefined {
  return bind ?? (plainSubmit ? "proposals" : undefined);
}

/** What Proposals' own button sends: the answer, plus any other inputs the card holds (its own state left out). */
export function withOtherAnswers(all: Record<string, unknown>, own: string | undefined, a: ProposalsAnswer): Record<string, unknown> {
  const rest = { ...all };
  if (own) delete rest[own];
  for (const k of ["picks", "notes", "note"]) delete rest[k];
  return { ...rest, ...a };
}

/** A level word for display: "Low", "Medium", "High". */
export function levelLabel(level: Level): string {
  return level[0].toUpperCase() + level.slice(1);
}
