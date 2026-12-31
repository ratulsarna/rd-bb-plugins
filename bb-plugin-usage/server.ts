import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { fetchAntigravityUsage } from "./lib/antigravity";
import { CARD_ORDER_CHANNEL, MAX_CARD_ORDER } from "./lib/card-order";
import { createClaudeCredentialRecovery } from "./lib/claude-recovery";
import { fetchOpenCodeGoUsage } from "./lib/opencode-go";
import { createUsageService, PROVIDER_NAMES, type ProviderId } from "./lib/usage";
import { fetchFleetUsage } from "./lib/fleet-usage";
import { fetchZaiUsage } from "./lib/zai";

const paceSchema = z
  .object({
    kind: z.enum(["deficit", "reserve", "on_pace"]),
    percentage: z.number().int().nonnegative(),
  })
  .strict();

const windowSchema = z
  .object({
    label: z.string(),
    remainingPercent: z.number().int().min(0).max(100),
    resetsAt: z.string().datetime().nullable(),
    pace: paceSchema.nullable(),
  })
  .strict();

const providerFields = {
  status: z.enum([
    "ok",
    "not_installed",
    "unauthenticated",
    "expired",
    "error",
    "offline",
  ]),
  accountEmail: z.string().nullable(),
  planLabel: z.string().nullable(),
  windows: z.array(windowSchema),
};

function providerSchema<Id extends ProviderId>(id: Id) {
  return z.object({
    id: z.literal(id),
    name: z.literal(PROVIDER_NAMES[id]),
    ...providerFields,
  }).strict();
}

const usageOutputSchema = z
  .object({
    fetchedAt: z.string().datetime(),
    providers: z
      .object({
        codex: providerSchema("codex"),
        claudeCode: z.array(
          providerSchema("claudeCode")
            .extend({
              accountId: z.string(),
              machines: z.array(
                z
                  .object({
                    id: z.string(),
                    name: z.string(),
                    status: providerFields.status,
                  })
                  .strict(),
              ),
            }),
        ),
        zai: providerSchema("zai"),
        openCodeGo: providerSchema("openCodeGo"),
        antigravity: providerSchema("antigravity"),
      })
      .strict(),
  })
  .strict();

const cardOrderSchema = z
  .object({ order: z.array(z.string().min(1)).max(MAX_CARD_ORDER) })
  .strict();

const CARD_ORDER_KEY = "card-order";
const USAGE_SNAPSHOT_KEY = "usage-snapshot";

export const rpcContract = defineRpcContract({
  getUsage: {
    input: z.object({ refresh: z.boolean().optional() }).strict(),
    output: usageOutputSchema,
  },
  getCardOrder: { input: z.object({}).strict(), output: cardOrderSchema },
  setCardOrder: { input: cardOrderSchema, output: cardOrderSchema },
});

export default function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    zaiApiKey: {
      type: "string",
      label: "Z.ai API key",
      description:
        "Coding plan API key from z.ai/manage-apikey/apikey. Sent only to api.z.ai to read quota.",
      secret: true,
    },
  });
  const claudeRecovery = createClaudeCredentialRecovery();
  const usage = createUsageService({
    fetchUsage: async () => {
      const [limits, zai, openCodeGo, antigravity] = await Promise.all([
        fetchFleetUsage({
          listHosts: () => bb.sdk.hosts.list(),
          getPrimaryHostId: async () =>
            (await bb.sdk.system.config()).primaryHostId,
          usageLimits: (args) => bb.sdk.system.usageLimits(args),
          claudeHealth: async ({ hostId, signal }) =>
            (await bb.sdk.system.providerStates({ hostId, signal })).providers.find(
              (provider) => provider.providerId === "claude-code",
            ) ?? null,
        }),
        settings.get().then(({ zaiApiKey }) => fetchZaiUsage(zaiApiKey)),
        fetchOpenCodeGoUsage(),
        fetchAntigravityUsage(),
      ]);
      return {
        ...limits,
        providers: { ...limits.providers, zai, openCodeGo, antigravity },
      };
    },
    recoverClaudeCredentials: claudeRecovery.recover,
    publishUsageUpdated: ({ fetchedAt }) => {
      bb.realtime.publish("usage-updated", { fetchedAt });
    },
    loadCached: async () => {
      const saved = await bb.storage.kv.get<unknown>(USAGE_SNAPSHOT_KEY);
      const parsed = usageOutputSchema.safeParse(saved);
      return parsed.success ? parsed.data : null;
    },
    saveCached: (value) => bb.storage.kv.set(USAGE_SNAPSHOT_KEY, value),
  });

  void usage.warm();

  bb.onDispose(() => {
    usage.dispose();
    claudeRecovery.dispose();
  });

  bb.rpc.register(rpcContract, {
    getUsage: (input) => usage.getUsage(input),
    async getCardOrder() {
      return { order: (await bb.storage.kv.get<string[]>(CARD_ORDER_KEY)) ?? [] };
    },
    async setCardOrder({ order }) {
      await bb.storage.kv.set(CARD_ORDER_KEY, order);
      bb.realtime.publish(CARD_ORDER_CHANNEL, {});
      return { order };
    },
  });
}
