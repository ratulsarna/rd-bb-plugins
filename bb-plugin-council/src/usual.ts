import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { MAX_SEATS, PROVIDER_ID, executionSchema, type Execution } from "./wire.js";

const KEY = "seats";
const PREFERRED = ["claude-code", "codex"];
const seatsSchema = executionSchema.array().min(2).max(MAX_SEATS);

const same = (a: Execution, b: Execution) => a.providerId === b.providerId && a.model === b.model;

/** Who the user talked with last, lead first: the ones to suggest next time. */
export function usualSeats(bb: Pick<BbPluginApi, "sdk" | "storage">) {
  /** Someone from another provider than those already in, when there is one. */
  async function another(taken: readonly Execution[]): Promise<Execution> {
    const rank = (id: string) => (PREFERRED.includes(id) ? PREFERRED.indexOf(id) : PREFERRED.length);
    const available = (await bb.sdk.providers.list())
      .filter((provider) => provider.available && provider.id !== PROVIDER_ID)
      .sort((a, b) => rank(a.id) - rank(b.id));
    const isIn = (id: string) => taken.some((seat) => seat.providerId === id);
    for (const { id } of [...available.filter((one) => !isIn(one.id)), ...available.filter((one) => isIn(one.id))]) {
      const { models } = await bb.sdk.providers.models({ providerId: id });
      const model = models.find((entry) => entry.isDefault) ?? models[0];
      if (model !== undefined) return { providerId: id, model: model.model, reasoningLevel: model.defaultReasoningEffort };
    }
    throw new Error("There is no model to bring in.");
  }

  async function seats(): Promise<Execution[]> {
    const saved = seatsSchema.safeParse(await bb.storage.kv.get(KEY));
    if (saved.success) return saved.data;
    const lead = await another([]);
    return [lead, await another([lead])];
  }

  return {
    another,
    seats,
    save: (next: readonly Execution[]) => bb.storage.kv.set(KEY, seatsSchema.parse(next)),
    /** Whom to bring in beside `host`: the usual ones, without a second copy of the host. */
    async guestsOf(host: Execution): Promise<Execution[]> {
      const guests = (await seats()).filter((seat) => !same(seat, host)).slice(0, MAX_SEATS - 1);
      return guests.length > 0 ? guests : [await another([host])];
    },
  };
}
