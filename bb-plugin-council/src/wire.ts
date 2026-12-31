// The bridge runs on the chat's machine and the council on the bb server. The
// bridge reaches it through an agent tool, which bb already routes and
// authenticates for every machine. One `start` per turn, then `poll`s until
// `done`; bb drops a request that stays silent for minutes, so polls are short.
import { z } from "zod";

export const PLUGIN_ID = "council";
export const PROVIDER_ID = "council";
export const TOOL_NAME = "council_turn";
export const SEATS_KIND = `${PLUGIN_ID}/seats` as const;
export const ROOM_CHANNEL = "room";
export const MAX_SEATS = 3;
export const MIN_SEATS = 2;
export const POLL_WAIT_MS = 20_000;

export const COUNCIL_MODEL = {
  id: "council", model: "council", displayName: "Council",
  description: "The models you brought in, in one chat",
  supportedReasoningEfforts: [{ reasoningEffort: "medium", description: "Each member keeps its own" }],
  defaultReasoningEffort: "medium", isDefault: true,
} as const;

/** A `PromptInput`, passed through untouched. */
export const blockSchema = z.object({ type: z.string() }).catchall(z.unknown());
export type Block = z.infer<typeof blockSchema>;

export const executionSchema = z.object({
  providerId: z.string().min(1),
  model: z.string().min(1),
  reasoningLevel: z.string().min(1),
  serviceTier: z.string().min(1).optional(),
});
export type Execution = z.infer<typeof executionSchema>;

export interface SeatIdentity {
  name: string;
  model: string;
}

export const doingSchema = z.enum(["thinking", "reading", "working", "needs-you"]);
export type Doing = z.infer<typeof doingSchema>;

/** What the provider bridge emits during a turn. */
export const seatsStateSchema = z.object({
  seats: z.array(
    z.object({
      name: z.string(),
      model: z.string(),
      threadId: z.string().nullable(),
      doing: doingSchema.nullable(),
    }),
  ),
});
export type SeatsState = z.infer<typeof seatsStateSchema>;

/** Which prompt role a member was running when it failed, so Retry repeats that exact part. */
export const retryCueSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("lead") }),
  z.object({ kind: z.literal("standIn"), lead: z.string() }),
  z.object({ kind: z.literal("weigh"), speaker: z.string() }),
  z.object({ kind: z.literal("reconsider") }),
  z.object({ kind: z.literal("named") }),
  z.object({ kind: z.literal("open") }),
  z.object({ kind: z.literal("discuss"), speaker: z.string() }),
  z.object({ kind: z.literal("close") }),
]);
export type RetryCue = z.infer<typeof retryCueSchema>;

/** One member as shown in the live seats bar and edit dialogs. */
export const roomSeatSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  model: z.string(),
  execution: executionSchema,
  threadId: z.string().nullable(),
  doing: doingSchema.nullable(),
  error: z.string().nullable(),
});
export type RoomSeat = z.infer<typeof roomSeatSchema>;

/** The live state of a council room, returned by RPC and pushed over realtime. */
export const roomViewSchema = z.object({
  revision: z.number().int().nonnegative(),
  leadId: z.string().min(1),
  busy: z.boolean(),
  seats: z.array(roomSeatSchema),
});
export type RoomView = z.infer<typeof roomViewSchema>;

/** A membership edit requested from the seats bar while the council is idle. */
export const roomChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("add"), execution: executionSchema }),
  z.object({ kind: z.literal("remove"), memberId: z.string().min(1) }),
  z.object({ kind: z.literal("change"), memberId: z.string().min(1), execution: executionSchema }),
  z.object({ kind: z.literal("lead"), memberId: z.string().min(1) }),
]);
export type RoomChange = z.infer<typeof roomChangeSchema>;

export const roomRealtimeSchema = z.object({
  threadId: z.string().min(1),
  view: roomViewSchema,
});

export const permissionModeSchema = z.enum(["accept-edits", "auto", "full"]);
export type PermissionMode = z.infer<typeof permissionModeSchema>;
export const providerOptionsSchema = z.object({ permissionMode: permissionModeSchema });

export const callSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("start"),
    input: z.array(blockSchema).min(1),
    permissionMode: permissionModeSchema,
  }),
  /** Something said while the round is still going; `cutsIn` when it was a person. */
  z.object({ op: z.literal("add"), turn: z.string(), input: z.array(blockSchema).min(1), cutsIn: z.boolean() }),
  z.object({
    op: z.literal("poll"),
    turn: z.string(),
    cursor: z.number().int().nonnegative(),
  }),
]);
export type Call = z.infer<typeof callSchema>;

export const newsSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), id: z.string(), text: z.string() }),
  z.object({ type: z.literal("textEnd"), id: z.string() }),
  z.object({ type: z.literal("seats"), state: seatsStateSchema }),
  z.object({
    type: z.literal("done"),
    status: z.enum(["completed", "failed", "interrupted"]),
    error: z.string().optional(),
  }),
]);
export type News = z.infer<typeof newsSchema>;

export const startedSchema = z.object({ turn: z.string() });
export const pollResultSchema = z.object({ news: z.array(newsSchema) });
/** `false`: the round had just ended, so the message needs a turn of its own. */
export const addedSchema = z.object({ added: z.boolean() });
