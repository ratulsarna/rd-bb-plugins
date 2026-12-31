// Modified for Ratul's Iris fork. See NOTICE.
import { CardRuntime, compile, type LoadResult } from "./program";
import { didYouMean } from "./text";
import { firstCardTitle } from "./pins";

export const MAX_STATE_READS = 16;
export const MAX_STATE_KEY = 300;

export const fenceKey = (message: string, language: string, ordinal: number) => `${message}#${language}#${ordinal}`;

export interface CardRef {
  /** The agent message's id. */
  message: string;
  /** Which ```iris fence in that message, from 0. */
  index: number;
  item: string;
  language: string;
  title: string;
  source: string;
}

const IRIS = new Set(["iris", "iris-app", "iris-react"]);

export function cardsInMessage(messageId: string, text: string): CardRef[] {
  const out: CardRef[] = [];
  const ordinals = new Map<string, number>();
  let open: { marker: string; language: string; body: string[] } | null = null;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (open) {
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1][0] === open.marker[0] && close[1].length >= open.marker.length) {
        if (IRIS.has(open.language)) {
          const source = open.body.join("\n");
          const title = firstCardTitle(source) ?? /<title>([^<]{1,120})<\/title>/.exec(source)?.[1] ?? `${open.language} block`;
          const { language } = open;
          const ordinal = ordinals.get(language) ?? 0;
          ordinals.set(language, ordinal + 1);
          const item = fenceKey(`item:${messageId}`, language, ordinal);
          out.push({ message: messageId, index: out.length, item, language, title, source });
        }
        open = null;
      } else open.body.push(line);
      continue;
    }
    const start = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/.exec(line);
    if (start) open = { marker: start[1], language: start[2].toLowerCase(), body: [] };
  }
  return out;
}

/** What the person set: the saved state without a component's own "@" progress keys. */
export function personInputs(state: unknown): Record<string, unknown> {
  if (!state || typeof state !== "object" || Array.isArray(state)) return {};
  return Object.fromEntries(Object.entries(state as Record<string, unknown>).filter(([k]) => !k.startsWith("@")));
}

/** Whether a saved state key belongs to this card. */
export function isCardKey(key: string, card: CardRef): boolean {
  return key.endsWith(`|${card.item}`);
}

/**
 * Where the agent's values wait for a card that has no saved state yet. The card's own key needs
 * the message's turn and parent, which only the renderer knows; it reads this one when its own is empty.
 */
export function pendingKey(threadId: string, card: Pick<CardRef, "item">): string {
  return `state:cardset:${threadId}:${card.item}`;
}

/** The pending key for a renderer's state key ("<thread>:...|item:<message>#<language>#<index>"), or null. */
export function pendingKeyFor(stateKey: string): string | null {
  const m = /^(thr_[A-Za-z0-9_-]+):.*\|(item:[^|]+#[a-z-]+#\d+)$/.exec(stateKey);
  return m ? pendingKey(m[1], { item: m[2] }) : null;
}

export type InputPlan = { ok: true; next: Record<string, unknown>; changed: string[] } | { ok: false; error: string };

const kind = (v: unknown) => (v === null || v === undefined ? "empty" : Array.isArray(v) ? "list" : typeof v === "object" ? "object" : typeof v);

/**
 * The card's inputs after the agent sets `values`: each must be one of the card's <state> names and
 * keep the type its state starts with (a number stays a number). Nothing is written here.
 */
export function planInputs(card: CardRef, current: Record<string, unknown>, values: Record<string, unknown>): InputPlan {
  if (card.language !== "iris") return { ok: false, error: `card "${card.title}" is an ${card.language} block: only \`\`\`iris cards have <state> inputs to set` };
  const program = compile(card.source);
  if (program.error) return { ok: false, error: `card "${card.title}" doesn't compile: ${program.error.message}` };
  const runtime = new CardRuntime(program, { load: () => new Promise<LoadResult>(() => undefined) });
  const names = program.states.map((s) => s.name);
  if (!names.length) return { ok: false, error: `card "${card.title}" has no <state> inputs` };
  const keys = Object.keys(values);
  if (!keys.length) return { ok: false, error: `name at least one input: ${names.join(", ")}` };
  for (const k of keys) {
    if (!names.includes(k)) {
      const hint = didYouMean(k, names);
      return { ok: false, error: `card "${card.title}" has no input "${k}".${hint ? ` Did you mean ${hint}?` : ""} Its inputs: ${names.join(", ")}` };
    }
    const start = runtime.getState(k);
    if (kind(start) !== "empty" && kind(values[k]) !== kind(start)) return { ok: false, error: `"${k}" holds a ${kind(start)} (it starts as ${JSON.stringify(start)}), not a ${kind(values[k])}` };
  }
  const changed = keys.filter((k) => JSON.stringify(current[k]) !== JSON.stringify(values[k]));
  return { ok: true, next: { ...current, ...values }, changed };
}
