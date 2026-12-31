import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { textBlock, type Reply } from "./room.js";
import type { Block, Doing, Execution, PermissionMode } from "./wire.js";

type Sdk = BbPluginApi["sdk"];
type Input = Parameters<Sdk["threads"]["send"]>[0]["input"];
type Row = { seq: number; type: string; scope?: unknown; data: unknown };

const PAGE = 100;
const POLL_MS = { live: 200, quiet: 600 };
const CHECK_MS = 2_000;
const SETTLE_MS = 60_000;
/** How long a message may sit without a turn starting before it counts as lost. */
const START_GRACE_MS = 20_000;

const TOOL_ITEMS = new Set([
  "commandExecution", "fileChange", "fileRead", "search", "webSearch", "webFetch",
  "imageView", "imageGeneration", "toolCall", "delegation", "extension",
]);

interface Item {
  type: string;
  id: string;
  text?: string;
  parentToolCallId?: string;
}

const withRules = (rules: string, blocks: Block[]) => [textBlock(`${rules}\n\n`), ...blocks] as Input;

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });

export interface AskOptions {
  signal: AbortSignal;
  permissionMode: PermissionMode;
  onText?: (text: string) => void;
  onDoing?: (what: Doing | "resumed") => void;
}

/** A member's own hidden chat in bb: ask it something and get its reply. */
export function memberThreads(sdk: Sdk) {
  /** The closest mode this provider has that allows no more than was asked. */
  async function permissionFor(providerId: string, wanted: PermissionMode) {
    const provider = (await sdk.providers.list()).find((entry) => entry.id === providerId);
    const modes = (provider?.capabilities.permissionModes ?? []) as PermissionMode[];
    const order: PermissionMode[] = ["full", "auto", "accept-edits"];
    return order.slice(order.indexOf(wanted)).find((mode) => modes.includes(mode)) ?? modes[0] ?? wanted;
  }

  async function lastSeq(threadId: string) {
    const [row] = await sdk.threads.events.list({ threadId, order: "desc", limit: 1 });
    return row === undefined ? 0 : Number(row.seq);
  }

  const settled = (threadId: string) => sdk.threads.wait({ threadId, status: "idle", timeoutMs: SETTLE_MS });

  /** The agent of `sourceThreadId`, memory and all. Rejects when its provider can't copy a session. */
  async function copyOf(sourceThreadId: string, council: string, title: string) {
    const { id } = await sdk.threads.fork({
      sourceThreadId, title, visibility: "hidden", lifecycleOwnerThreadId: council,
    });
    await settled(id);
    return id;
  }

  async function begin(args: {
    council: string; projectId: string; environmentId: string; title: string;
    execution: Execution; blocks: Block[]; permissionMode: PermissionMode; rules: string;
  }) {
    const { id } = await sdk.threads.spawn({
      ...args.execution,
      permissionMode: await permissionFor(args.execution.providerId, args.permissionMode),
      projectId: args.projectId,
      environment: { type: "reuse", environmentId: args.environmentId },
      lifecycleOwnerThreadId: args.council,
      visibility: "hidden",
      title: args.title,
      input: withRules(args.rules, args.blocks),
    });
    return id;
  }

  /** Each provider compacts its own session when it runs full, and a summary of the rules is not the rules. */
  async function compactedSince(threadId: string, seq: number) {
    for (let cursor = seq; ; ) {
      const rows = (await sdk.threads.events.list({ threadId, types: ["item/completed"], afterSeq: cursor, limit: PAGE })) as Row[];
      if (rows.some((row) => (row.data as { item?: Item }).item?.type === "contextCompaction")) return true;
      if (rows.length < PAGE) return false;
      cursor = Number(rows.at(-1)!.seq);
    }
  }

  /** Send to an existing member, with the rules if they may not have them any more. Returns where its new turn starts in the log. */
  async function send({ threadId, execution, blocks, permissionMode, rules, rulesAt }: {
    threadId: string; execution: Execution; blocks: Block[]; permissionMode: PermissionMode; rules: string; rulesAt: number | null;
  }) {
    const thread = await sdk.threads.get({ threadId });
    if (thread.status !== "idle" && thread.status !== "error") {
      // A turn nobody waits for any more.
      await sdk.threads.stop({ threadId });
      await settled(threadId);
    }
    const since = await lastSeq(threadId);
    const needsRules = rulesAt === null || (await compactedSince(threadId, rulesAt));
    await sdk.threads.send({
      threadId,
      mode: "start",
      model: execution.model,
      reasoningLevel: execution.reasoningLevel,
      ...(execution.serviceTier === undefined ? {} : { serviceTier: execution.serviceTier }),
      input: needsRules ? withRules(rules, blocks) : (blocks as Input),
      permissionMode: await permissionFor(thread.providerId, permissionMode),
    });
    return since;
  }

  /** Follow the turn that starts after `since` to its end. */
  async function follow(threadId: string, since: number, options: AskOptions): Promise<Reply> {
    const { signal, onText, onDoing } = options;
    const messages = new Map<string, string>();
    let shown = 0;
    let cursor = since;
    let turnId: string | null = null;
    let steps = 0;
    let waiting = false;
    let trouble: string | undefined;
    let nextCheck = Date.now() + CHECK_MS;
    const lost = Date.now() + START_GRACE_MS;

    const write = (id: string, text: string) => {
      const before = messages.get(id);
      messages.set(id, (before ?? "") + text);
      if (text === "") return;
      onText?.(before === undefined || before === "" ? (shown++ > 0 ? `\n\n${text}` : text) : text);
    };

    while (!signal.aborted) {
      const rows = (await sdk.threads.events.list({
        threadId, afterSeq: cursor, limit: PAGE, signal,
      })) as Row[];
      for (const row of rows) {
        cursor = Math.max(cursor, Number(row.seq));
        const data = row.data as { item?: Item; itemId?: string; delta?: string; status?: string; error?: { message?: string }; message?: string; detail?: string; parentToolCallId?: string };
        const inTurn = (row.scope as { turnId?: string } | undefined)?.turnId ?? null;
        if (row.type === "turn/started" && turnId === null && data.parentToolCallId === undefined) turnId = inTurn;
        const item = data.item?.parentToolCallId === undefined ? data.item : undefined;
        if (item?.type === "agentMessage") {
          const have = messages.get(item.id) ?? "";
          const text = item.text ?? "";
          if (row.type === "item/started") write(item.id, text);
          // Some agents send a message whole, without streaming it first.
          else if (row.type === "item/completed" && text.startsWith(have)) write(item.id, text.slice(have.length));
        } else if (row.type === "item/agentMessage/delta" && messages.has(data.itemId ?? "")) {
          write(data.itemId!, data.delta ?? "");
        } else if (item !== undefined && TOOL_ITEMS.has(item.type)) {
          if (row.type === "item/started") onDoing?.("working");
          if (row.type === "item/completed") steps += 1;
        }
        if (row.type === "provider/error" || row.type === "system/error") trouble = data.detail ?? data.message;
        if (row.type === "turn/completed" && (turnId === null || inTurn === turnId)) {
          if (data.status !== "completed") {
            throw new Error(trouble ?? data.error?.message ?? (data.status === "interrupted" ? "It was stopped." : "It failed."));
          }
          const said = [...messages.values()].map((text) => text.trim()).filter((text) => text !== "");
          return { text: said.join("\n\n"), answer: said.at(-1) ?? "", steps };
        }
      }
      if (rows.length >= PAGE) continue;
      if (Date.now() >= nextCheck) {
        nextCheck = Date.now() + CHECK_MS;
        const pending = (await sdk.threads.interactions.list({ threadId, signal })).some((entry) => entry.status === "pending");
        if (pending !== waiting) onDoing?.(pending ? "needs-you" : "resumed");
        waiting = pending;
        if (turnId === null && Date.now() > lost) {
          const { status, queuedMessageCount } = await sdk.threads.get({ threadId });
          if (status === "error" || (status === "idle" && queuedMessageCount === 0)) throw new Error(trouble ?? "It didn't start.");
        }
      }
      await sleep(onText === undefined ? POLL_MS.quiet : POLL_MS.live, signal);
    }
    throw new Error("Stopped.");
  }

  return {
    copyOf, begin, send, follow,
    stop: (threadId: string) => sdk.threads.stop({ threadId }).then(() => undefined, () => undefined),
  };
}
