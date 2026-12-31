// The Council provider's bridge. It thinks nothing itself: each turn is handed
// to the council on the bb server, and what the members say comes back as this
// chat's messages. The channel is described in wire.ts.
import {
  BRIDGE_INBOUND_REQUEST_METHODS,
  BRIDGE_JSON_RPC_ERRORS,
  BRIDGE_NOTIFICATION_METHODS,
  BRIDGE_REQUEST_METHODS,
  PROVIDER_BRIDGE_PROTOCOL_VERSION,
  THREAD_DELTA_GRAMMAR_V3,
  THREAD_DELTA_NOTIFICATION_METHOD,
  createBridgeIo,
  decodeToolCallResponsePayload,
  experimental_defineProviderBridge,
  initializeParamsSchema,
  modelListParamsSchema,
  runBridgeRequest,
  threadResumeParamsSchema,
  threadStartParamsSchema,
  threadStopParamsSchema,
  turnStartParamsSchema,
  turnSteerParamsSchema,
  type ClientTurnRequestId,
  type ThreadDelta,
} from "@get-bb/plugin-sdk/provider-bridge";
import type { z } from "zod";
import {
  COUNCIL_MODEL, SEATS_KIND, TOOL_NAME, addedSchema, pollResultSchema, providerOptionsSchema, startedSchema,
  type Block, type Call,
} from "./wire.js";

const RETRIES = 5;

interface Running {
  id: string | null;
  stopped: boolean;
  openMessages: Set<string>;
  started: PromiseWithResolvers<void>;
  ended: PromiseWithResolvers<void>;
}
interface Session {
  threadId: string;
  providerThreadId: string;
  turn: Running | null;
}
type RequestId = string | number;

const io = createBridgeIo<{ jsonrpc: "2.0" } & Record<string, unknown>>();
const sessions = new Map<string, Session>();
const waiting = new Map<string, { resolve(value: unknown): void; reject(error: Error): void }>();
let counter = 0;

const notify = (method: string, params: Record<string, unknown>) => io.send({ jsonrpc: "2.0", method, params });
const emit = (threadId: string, deltas: ThreadDelta[]) => {
  if (deltas.length > 0) notify(THREAD_DELTA_NOTIFICATION_METHOD, { threadId, deltas });
};

async function call<T>(session: Session, args: Call, schema: z.ZodType<T>): Promise<T> {
  const id = `council-${++counter}`;
  const response = await new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    io.send({
      jsonrpc: "2.0", id, method: BRIDGE_INBOUND_REQUEST_METHODS.toolCall,
      params: {
        providerThreadId: session.providerThreadId, threadId: session.threadId,
        turnId: null, callId: id, tool: TOOL_NAME, arguments: args,
      },
    });
  });
  const result = decodeToolCallResponsePayload(response);
  if (result.isError) throw new Error(result.content || "The council didn't answer.");
  return schema.parse(JSON.parse(result.content));
}

const closeMessage = (id: string): ThreadDelta => ({
  kind: "item.textClose", key: { providerItemId: id }, channel: "agentMessage",
});

function finish(session: Session, turn: Running, status: "completed" | "failed" | "interrupted", error?: string) {
  if (session.turn !== turn) return;
  session.turn = null;
  turn.started.resolve();
  emit(session.threadId, [
    ...[...turn.openMessages].map(closeMessage),
    { kind: "turn.boundary", status, ...(error === undefined ? {} : { error: { message: error } }) },
  ]);
  turn.ended.resolve();
}

async function runTurn(session: Session, input: readonly unknown[], options: unknown, clientRequestId?: ClientTurnRequestId) {
  const turn: Running = {
    id: null, stopped: false, openMessages: new Set(),
    started: Promise.withResolvers(), ended: Promise.withResolvers(),
  };
  session.turn = turn;
  emit(session.threadId, [
    ...(clientRequestId === undefined ? [] : [{ kind: "input.accepted" as const, clientRequestId }]),
    { kind: "turn.open" },
  ]);
  try {
    const { permissionMode } = providerOptionsSchema.parse(options);
    turn.id = (await call(session, { op: "start", input: input as Block[], permissionMode }, startedSchema)).turn;
    turn.started.resolve();
    let cursor = 0;
    let failures = 0;
    while (!turn.stopped) {
      const { news } = await call(session, { op: "poll", turn: turn.id, cursor }, pollResultSchema).then(
        (result) => {
          failures = 0;
          return result;
        },
        async (error: unknown) => {
          if (++failures >= RETRIES) throw error;
          await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** failures));
          return { news: [] };
        },
      );
      if (turn.stopped) return;
      cursor += news.length;
      const deltas: ThreadDelta[] = [];
      for (const item of news) {
        if (item.type === "text") {
          // Item ids must stay unique across the chat, not just the turn.
          const id = `${turn.id}-${item.id}`;
          turn.openMessages.add(id);
          deltas.push({ kind: "item.textDelta", key: { providerItemId: id }, channel: "agentMessage", text: item.text });
        } else if (item.type === "textEnd") {
          const id = `${turn.id}-${item.id}`;
          turn.openMessages.delete(id);
          deltas.push(closeMessage(id));
        } else if (item.type === "seats") {
          deltas.push({ kind: "extension.state", extensionKind: SEATS_KIND, payload: item.state });
        } else {
          emit(session.threadId, deltas);
          return finish(session, turn, item.status, item.error);
        }
      }
      emit(session.threadId, deltas);
    }
  } catch (error) {
    finish(session, turn, "failed", error instanceof Error ? error.message : String(error));
  }
}

function openSession(threadId: string, providerThreadId: string): Session {
  const previous = sessions.get(threadId);
  if (previous?.turn) previous.turn.stopped = true;
  const session: Session = { threadId, providerThreadId, turn: null };
  sessions.set(threadId, session);
  notify(BRIDGE_NOTIFICATION_METHODS.threadIdentity, { threadId, providerThreadId });
  emit(threadId, [{ kind: "session.reset" }]);
  return session;
}

/** A request handler that only ever sees valid params. */
const handle = <T>(schema: z.ZodType<T>, run: (id: RequestId, params: T) => void | Promise<void>) =>
  (id: RequestId, params: unknown) => {
    const parsed = schema.safeParse(params);
    if (parsed.success) return void run(id, parsed.data);
    io.send({
      jsonrpc: "2.0", id,
      error: { code: BRIDGE_JSON_RPC_ERRORS.INVALID_PARAMS, message: "Invalid params", data: parsed.error.issues },
    });
  };

const handlers: Record<string, (id: RequestId, params: unknown) => void> = {
  [BRIDGE_REQUEST_METHODS.initialize]: handle(initializeParamsSchema, (id) =>
    io.sendResult(id, {
      protocolVersion: PROVIDER_BRIDGE_PROTOCOL_VERSION,
      capabilities: {
        grammarVersions: [THREAD_DELTA_GRAMMAR_V3, THREAD_DELTA_GRAMMAR_V3],
        sessionRestore: true, threadArchive: false, threadRename: false, threadGoalClear: false,
        fork: "none", approvalEnforcedBy: "provider", steerMode: "queue",
      },
    })),
  [BRIDGE_REQUEST_METHODS.modelList]: handle(modelListParamsSchema, (id) =>
    io.sendResult(id, { models: [COUNCIL_MODEL], selectedOnlyModels: [] })),
  [BRIDGE_REQUEST_METHODS.threadStart]: handle(threadStartParamsSchema, (id, { threadId, input, options }) => {
    const session = openSession(threadId, `council-${threadId}`);
    io.sendResult(id, { providerThreadId: session.providerThreadId, sessionRestorable: true });
    if (input !== undefined && input.length > 0) void runTurn(session, input, options.providerOptions);
  }),
  [BRIDGE_REQUEST_METHODS.threadResume]: handle(threadResumeParamsSchema, (id, { threadId, providerThreadId }) => {
    openSession(threadId, providerThreadId);
    io.sendResult(id, { providerThreadId, sessionRestorable: true });
  }),
  [BRIDGE_REQUEST_METHODS.turnStart]: handle(turnStartParamsSchema, (id, { threadId, input, options, clientRequestId }) => {
    const session = sessions.get(threadId);
    if (session === undefined || session.turn !== null) {
      return io.sendError(id, BRIDGE_JSON_RPC_ERRORS.INVALID_PARAMS, session === undefined ? `No session for ${threadId}` : "The council is still talking");
    }
    io.sendResult(id, {});
    void runTurn(session, input, options.providerOptions, clientRequestId);
  }),
  [BRIDGE_REQUEST_METHODS.turnSteer]: handle(turnSteerParamsSchema, async (id, { threadId, input, interrupt, clientRequestId }) => {
    const session = sessions.get(threadId);
    const turn = session?.turn;
    if (session !== undefined && turn) {
      await turn.started.promise;
      if (turn.id !== null) {
        const { added } = await call(
          session, { op: "add", turn: turn.id, input: input as Block[], cutsIn: interrupt !== false }, addedSchema,
        ).catch(() => ({ added: false }));
        if (added) {
          emit(threadId, [{ kind: "input.accepted", clientRequestId }]);
          return io.sendResult(id, {});
        }
      }
      // bb answers this refusal with a new turn, which can only open once this one is closed.
      await turn.ended.promise;
    }
    io.sendError(id, BRIDGE_JSON_RPC_ERRORS.NO_ACTIVE_TURN, "The council has gone quiet");
  }),
  [BRIDGE_REQUEST_METHODS.threadStop]: handle(threadStopParamsSchema, (id, { threadId, intent }) => {
    // The members are stopped on the bb server, which sees this chat settle.
    const session = sessions.get(threadId);
    const turn = session?.turn;
    if (session !== undefined && turn) {
      turn.stopped = true;
      if (intent === "interrupt") finish(session, turn, "interrupted");
    }
    sessions.delete(threadId);
    io.sendResult(id, {});
  }),
};

export function handleLine(line: string): void {
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (typeof message !== "object" || message === null || Array.isArray(message)) return;
  const { id, method, params, result, error } = message as Record<string, unknown>;
  if (typeof method === "string") {
    if (typeof id !== "string" && typeof id !== "number") return;
    const handler = handlers[method];
    if (handler === undefined) return io.sendError(id, BRIDGE_JSON_RPC_ERRORS.METHOD_NOT_FOUND, `Method not found: ${method}`);
    runBridgeRequest({
      request: { id, method, params }, sendError: io.sendError,
      handleRequest: async (request) => handler(request.id, request.params),
    });
    return;
  }
  const waiter = waiting.get(String(id));
  if (waiter === undefined) return;
  waiting.delete(String(id));
  if (error === undefined) waiter.resolve(result);
  else waiter.reject(new Error(String((error as { message?: unknown }).message ?? "The request failed.")));
}

export const experimental_providerBridge = experimental_defineProviderBridge({
  handleLine,
  onClose() {
    for (const session of sessions.values()) if (session.turn) session.turn.stopped = true;
    for (const waiter of waiting.values()) waiter.reject(new Error("bb closed the connection."));
    waiting.clear();
  },
});
