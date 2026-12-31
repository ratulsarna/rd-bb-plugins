// A card's saved state (sliders, tabs, toggles), shared across the person's devices. Cards write
// under "state:<key>", next to rows only the server writes: a thread's pins and the values the
// agent set for a card. A card's key can never name one of those.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { pendingKeyFor } from "../core/cards";
import { MAX_KV_BYTES, jsonBytes } from "./cache";

/** Key prefixes under "state:" that belong to the server: pins, the pre-1.10 pin, and agent-set card values. */
const RESERVED = /^(pins|pin|cardset):/;

/** Whether a card may read and write this state key. */
export const cardStateKey = (key: string): boolean => !RESERVED.test(key);

export function createState(kv: BbPluginApi["storage"]["kv"]) {
  return {
    async get(key: string): Promise<{ state: Record<string, unknown> | null }> {
      if (!cardStateKey(key)) return { state: null };
      const state = await kv.get<Record<string, unknown>>(`state:${key}`);
      if (state && typeof state === "object" && !Array.isArray(state)) return { state };
      // Values the agent set (iris_card_set) before the card saved any of its own.
      const pending = pendingKeyFor(key);
      const set = pending ? await kv.get<Record<string, unknown>>(pending) : null;
      return { state: set && typeof set === "object" && !Array.isArray(set) ? set : null };
    },
    async set(key: string, state: Record<string, unknown>): Promise<{ ok: boolean }> {
      if (!cardStateKey(key)) return { ok: false };
      // Measured as bb stores it, in UTF-8 bytes: 100,000 emoji are 400 KB, not 100,000 characters.
      if (jsonBytes(state) > MAX_KV_BYTES) return { ok: false };
      await kv.set(`state:${key}`, state);
      return { ok: true };
    },
  };
}
