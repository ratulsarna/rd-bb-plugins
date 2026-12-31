// Modified for Ratul's Iris fork. See NOTICE.
// The thread's own cards. The agent reads back what the person set in its cards (a slider, a pick,
// notes) without asking, and sets a card's inputs, checked against the card's own <state> names and
// types; an open card hears it and redraws with the new values.
import { KeyedQueue } from "../shared/keyed-queue";
import { PluginCliError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { formatReport } from "../core/check";
import { cardsInMessage, isCardKey, pendingKey, personInputs, planInputs, type CardRef } from "../core/cards";
import { MAX_KV_BYTES, jsonBytes } from "./cache";
import type { Checks } from "./checks";

const MAX_CARDS = 30;

export type CardWithInputs = Omit<CardRef, "source" | "item"> & { n: number; inputs: Record<string, unknown> };
type ListedCard = { card: CardRef; n: number; key: string | null };
export type SetResult = { ok: true; card: CardWithInputs; changed: string[]; report: string } | { ok: false; error: string };

function withInputs({ card, n }: ListedCard, inputs: Record<string, unknown>): CardWithInputs {
  const { message, index, language, title } = card;
  return { message, index, language, title, n, inputs };
}

export function createCards(deps: { bb: BbPluginApi; checks: Checks }) {
  const { bb, checks } = deps;
  const kv = bb.storage.kv;
  const locks = new KeyedQueue();

  async function listCards(threadId: string): Promise<ListedCard[]> {
    // Finished items, newest first, a page of 100 at a time until MAX_CARDS cards turn up (at most 5
    // pages), then read oldest first. An agent message's text is final in its item/completed event.
    type Row = { seq?: number | string; type?: string; data?: { item?: { type?: string; id?: string; text?: string } } };
    const pages: Row[] = [];
    let before: string | undefined;
    let found = 0;
    for (let page = 0; page < 5; page++) {
      const rows = (await bb.sdk.threads.events.list({ threadId, types: ["item/completed"], order: "desc", limit: "100", ...(before ? { beforeSeq: before } : {}) })) as unknown as Row[];
      if (!Array.isArray(rows) || !rows.length) break;
      pages.push(...rows);
      for (const r of rows) if (r.data?.item?.type === "agentMessage") found += r.data.item.text?.match(/```iris/g)?.length ?? 0;
      if (rows.length < 100 || found >= MAX_CARDS) break;
      before = String(rows[rows.length - 1].seq);
    }
    // One entry per message, its last completed text, kept in the order the messages first appeared.
    const messages = new Map<string, string>();
    for (const e of pages.reverse()) {
      const item = e.type === "item/completed" ? e.data?.item : undefined;
      if (item?.type === "agentMessage" && typeof item.id === "string" && typeof item.text === "string") messages.set(item.id, item.text);
    }
    const cards: CardRef[] = [...messages].flatMap(([id, text]) => cardsInMessage(id, text));
    const recent = cards.slice(-MAX_CARDS);
    const keys = await kv.list(`state:${threadId}:`);
    return recent.map((card, k) => ({ card, n: cards.length - recent.length + k + 1, key: keys.find((x) => isCardKey(x, card)) ?? null }));
  }

  /** What the card holds now: its own saved state, else values the agent set before it saved any. */
  async function cardState(threadId: string, c: ListedCard): Promise<Record<string, unknown>> {
    const own = c.key ? await kv.get<unknown>(c.key) : null;
    const state = own ?? (await kv.get<unknown>(pendingKey(threadId, c.card)));
    return state && typeof state === "object" && !Array.isArray(state) ? (state as Record<string, unknown>) : {};
  }

  const readInputs = (threadId: string, listed: ListedCard[]) =>
    Promise.all(listed.map(async (c) => withInputs(c, personInputs(await cardState(threadId, c)))));

  async function threadCards(threadId: string): Promise<CardWithInputs[]> {
    return readInputs(threadId, await listCards(threadId));
  }

  /** A card by its number from the list, or by its stable id "<message>#<index>" (numbers shift once old cards leave the list). */
  function setCardInputs(threadId: string, which: number | string, values: Record<string, unknown>): Promise<SetResult> {
    return locks.run(threadId, async (): Promise<SetResult> => {
      const listed = await listCards(threadId);
      const c = listed.find((x) => (typeof which === "number" ? x.n === which : `${x.card.message}#${x.card.index}` === which.replace(/^#/, "")));
      // The list just read answers a miss too: no second read of the thread's events.
      if (!c) return { ok: false, error: listed.length ? `No card ${typeof which === "number" ? `#${which}` : which} here.\n${cardList(await readInputs(threadId, listed))}` : "No Iris cards in this thread yet." };
      const current = await cardState(threadId, c);
      const plan = planInputs(c.card, current, values);
      if (!plan.ok) return plan;
      if (jsonBytes(plan.next) > MAX_KV_BYTES) return { ok: false, error: `the values are too large to store (${MAX_KV_BYTES / 1024} KB at most)` };
      // Only the card itself with the new values can refuse: a file it loads may not exist yet, and the card shows that live.
      const saved = personInputs(plan.next);
      const own = checks.gate(c.card.source, saved);
      if (!own.report.ok) return { ok: false, error: `The card errors with those values, so nothing was set.\n${formatReport(own.report)}` };
      const report = (await checks.checkSource(c.card.source, threadId, saved, own.asked)).text;
      await kv.set(c.key ?? pendingKey(threadId, c.card), plan.next);
      bb.realtime.publish("iris-card-state", { threadId, item: c.card.item });
      return { ok: true, card: withInputs(c, saved), changed: plan.changed, report };
    });
  }

  return { listCards, threadCards, setCardInputs };
}

export type Cards = ReturnType<typeof createCards>;

export const cardList = (cards: CardWithInputs[]) =>
  cards.length
    ? cards.map((c) => `#${c.n} (id ${c.message}#${c.index}) "${c.title}" (${c.language})${Object.keys(c.inputs).length ? `: ${JSON.stringify(c.inputs)}` : ": nothing set"}`).join("\n")
    : "No Iris cards in this thread yet.";

export const setText = (r: Extract<SetResult, { ok: true }>) =>
  `${r.changed.length ? `Set ${r.changed.map((k) => `${k} = ${JSON.stringify(r.card.inputs[k])}`).join(", ")}` : "Nothing changed"} in card #${r.card.n} "${r.card.title}". An open card redraws with it now; the person can still change it.\n\n${r.report}`;

/** CLI values: name=value, where value is JSON when it parses (20, true, ["a"]) and text otherwise. */
export function parseAssignments(pairs: readonly string[], json: string | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (json) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      throw new PluginCliError("--json isn't valid JSON", { code: "invalid" });
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new PluginCliError("--json takes an object of input names and values", { code: "invalid" });
    Object.assign(out, parsed);
  }
  for (const pair of pairs) {
    const eq = pair.indexOf("=");
    if (eq < 1) throw new PluginCliError(`"${pair}" isn't name=value`, { code: "invalid", hint: "For example: bb iris set 2 seats=20 plan=Pro" });
    const raw = pair.slice(eq + 1);
    let value: unknown = raw;
    try {
      value = JSON.parse(raw);
    } catch {
      value = raw;
    }
    out[pair.slice(0, eq)] = value;
  }
  return out;
}
