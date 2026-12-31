import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { councils } from "./src/council.js";
import {
  COUNCIL_MODEL, MAX_SEATS, PROVIDER_ID, TOOL_NAME, callSchema, executionSchema,
  roomChangeSchema, roomViewSchema, seatsStateSchema,
} from "./src/wire.js";

const seats = z.object({ seats: z.array(executionSchema) });
/** The chat whose agent already has the first seat, or null. */
const besides = z.object({ besides: z.string().min(1).nullable() });

export const rpcContract = defineRpcContract({
  /** Whom to suggest: a whole council, or the guests besides the agent of a chat. */
  suggest: { input: besides, output: seats },
  /** One more for these seats. */
  another: { input: besides.merge(seats), output: executionSchema },
  /** The next council started from the New thread screen has these seats, lead first. */
  remember: { input: z.object({ seats: z.array(executionSchema).min(2).max(MAX_SEATS) }), output: z.null() },
  /** Live state of an existing council room, or null if not set up yet. */
  room: { input: z.object({ threadId: z.string().min(1) }), output: roomViewSchema.nullable() },
  /** Add, remove, swap a seat, or transfer leadership while idle. */
  edit: {
    input: z.object({
      threadId: z.string().min(1),
      revision: z.number().int().nonnegative(),
      change: roomChangeSchema,
    }),
    output: roomViewSchema,
  },
  /** Ask just the failed member to retry its part of the last round. */
  retry: {
    input: z.object({
      threadId: z.string().min(1),
      memberId: z.string().min(1),
    }),
    output: roomViewSchema,
  },
  open: {
    input: z.object({
      sourceThreadId: z.string().min(1),
      guests: z.array(executionSchema).min(1).max(MAX_SEATS - 1),
      message: z.string().trim().min(1),
    }),
    output: z.object({ threadId: z.string() }),
  },
});

export default function plugin(bb: BbPluginApi) {
  const council = councils(bb);

  bb.providers.register({
    id: PROVIDER_ID,
    displayName: "Council",
    icon: "./icons/council.svg",
    capabilities: {
      supportsServiceTier: false, supportsNativeUserQuestion: false, fork: "none",
      supportsManualCompaction: false, supportsThreadArchive: false, supportsThreadRename: false,
      permissionModes: ["accept-edits", "auto", "full"], reasoningLevels: ["medium"],
    },
    reasoningLevels: [{ id: "medium", label: "Each their own" }],
    composerActions: [],
    completedTurnDisplay: "flat",
    extensionKinds: { seats: { state: seatsStateSchema } },
    models: { fallback: [{ ...COUNCIL_MODEL, supportedReasoningEfforts: [...COUNCIL_MODEL.supportedReasoningEfforts] }], scope: "host" },
    strings: {
      signInHint: "A council uses the models you bring in. Sign in to each of them.",
      expiredHint: "One of the models in this council needs you to sign in again.",
      installUrl: "https://getbb.app",
    },
    deriveProviderOptions: ({ permissionMode }) => ({ permissionMode }),
  });

  bb.agents.registerTool({
    name: TOOL_NAME,
    description: "Internal: how the Council provider reaches its plugin. Not for agents.",
    parameters: z.object({ op: z.enum(["start", "add", "poll"]) }).passthrough(),
    async execute(raw, { threadId, signal }) {
      const call = callSchema.parse(raw);
      switch (call.op) {
        case "start":
          return JSON.stringify({ turn: council.start(threadId, call.input, call.permissionMode) });
        case "add":
          return JSON.stringify({ added: council.add(threadId, call.turn, call.input, call.cutsIn) });
        case "poll":
          return JSON.stringify({ news: await council.news(threadId, call.turn, call.cursor, signal) });
      }
    },
  });
  bb.agents.configure(({ provider }) => ({ tools: provider.id === PROVIDER_ID ? [TOOL_NAME] : [], skills: [] }));

  bb.rpc.register(rpcContract, {
    suggest: async ({ besides }) => ({ seats: await council.suggest(besides) }),
    another: ({ besides, seats }) => council.another(besides, seats),
    remember: async ({ seats }) => {
      await council.remember(seats);
      return null;
    },
    room: ({ threadId }) => council.room(threadId),
    edit: (request) => council.edit(request),
    retry: (request) => council.retry(request),
    open: async (request) => ({ threadId: await council.open(request) }),
  });

  bb.events.on("experimental_thread.settled", ({ thread }) => council.settled(thread.id, thread.updatedAt));
  bb.events.on("thread.deleted", ({ thread }) => council.forget(thread.id));
  bb.onDispose(() => council.dispose());
}
