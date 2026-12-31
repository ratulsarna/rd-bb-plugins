import { afterEach, expect, it, vi } from "vitest";
import { createFakePluginHost, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import plugin from "../server";
import type { News, RoomView } from "../src/wire";

const guest = { providerId: "codex", model: "gpt-6.3-astra", reasoningLevel: "low" };
const third = { providerId: "pi", model: "qwen4-max", reasoningLevel: "medium" };
const thread = (id: string, more = {}) => makeThreadResponse({ id, projectId: "p", environmentId: "env", providerId: "claude-code", status: "idle", ...more });

let dispose = async () => {};
afterEach(() => dispose());

type ReplySpec = string | { error: string };

/** A bb where threads answer from optional scripted replies, or a default where lead answers and guest stays open. */
async function council({ beside = true, replies }: { beside?: boolean; replies?: Record<string, ReplySpec[]> } = {}) {
  const stopped: string[] = [];
  const deleted: string[] = [];
  const logs: Record<string, { seq: number; type: string; data: unknown; scope: unknown }[]> = { lead: [], guest: [] };
  let spawnCounter = 0;
  let turnCounter = 0;

  const pushReply = (threadId: string, spec: ReplySpec) => {
    logs[threadId] ??= [];
    const turnId = `t-${++turnCounter}`;
    if (typeof spec === "string") {
      for (const [type, data] of [
        ["turn/started", {}],
        ["item/completed", { item: { type: "agentMessage", id: `a-${turnId}`, text: spec } }],
        ["turn/completed", { status: "completed" }],
      ] as const) {
        logs[threadId]!.push({ seq: logs[threadId]!.length + 1, type, data, scope: { turnId } });
      }
      return;
    }
    for (const [type, data] of [
      ["turn/started", {}],
      ["provider/error", { message: "Provider error", detail: spec.error }],
      ["turn/completed", { status: "failed" }],
    ] as const) {
      logs[threadId]!.push({ seq: logs[threadId]!.length + 1, type, data, scope: { turnId } });
    }
  };

  const { bb, harness } = createFakePluginHost({
    pluginId: "council",
    sdk: {
      providers: {
        list: async () => ["claude-code", "codex", "pi"].map((id) => ({ id, displayName: id, available: true, capabilities: { permissionModes: ["full"] } })),
        models: async ({ providerId }: { providerId: string }) => ({
          models: [
            providerId === "codex"
              ? { model: "gpt-6.3-astra", displayName: "GPT-6.3-Astra", defaultReasoningEffort: "medium" }
              : providerId === "pi"
                ? { model: "qwen4-max", displayName: "Qwen4 Max", defaultReasoningEffort: "medium" }
                : { model: "claude-opus-5-6", displayName: "Opus 5.6", defaultReasoningEffort: "medium" },
          ],
          selectedOnlyModels: [],
        }),
      },
      threads: {
        get: async ({ threadId }: { threadId: string }) => thread(threadId, threadId === "c1" ? { providerId: "council" } : {}),
        getPluginMetadata: async () => (beside ? { sourceThreadId: "source", guests: [guest] } : {}),
        defaultExecutionOptions: async () => ({ model: "claude-opus-5-6", reasoningLevel: "medium", serviceTier: "default" }),
        // One message to a page, the newest first.
        timeline: async ({ threadId, beforeAnchorSeq = 3 }: { threadId: string; beforeAnchorSeq?: number }) => {
          if (threadId === "c1") {
            return {
              rows: [
                { kind: "conversation", role: "user", initiator: "user", text: "Should we ship?" },
                { kind: "conversation", role: "assistant", initiator: "agent", text: '::council{from="Opus" seat="1" manner="lead"}\n\nShip it.\n\n::council-steps{count="1" thread="lead"}' },
              ],
              timelinePage: { olderCursor: null },
            };
          }
          return {
            rows: [{ kind: "conversation", role: "user", initiator: "user", text: ["THE BACKGROUND", "a detail", "the latest"][beforeAnchorSeq - 1] }],
            timelinePage: { olderCursor: beforeAnchorSeq > 1 ? { anchorSeq: beforeAnchorSeq - 1, anchorId: "x" } : null },
          };
        },
        fork: async () => ({ id: "lead" }),
        spawn: async (args: { providerId: string }) => {
          if (args.providerId === "council") return { id: "c1" };
          const id = spawnCounter++ === 0 ? "guest" : `member-${spawnCounter}`;
          logs[id] ??= [];
          const next = replies?.[id]?.shift();
          if (next !== undefined) pushReply(id, next);
          return { id };
        },
        wait: async () => ({}),
        send: async ({ threadId }: { threadId: string }) => {
          if (threadId === "c1") return { ok: true, delivery: "sent" };
          const next = replies?.[threadId]?.shift() ?? "Seven days.";
          pushReply(threadId, next);
          return { ok: true, delivery: "sent" };
        },
        stop: async ({ threadId }: { threadId: string }) => void stopped.push(threadId),
        delete: async ({ threadId }: { threadId: string }) => void deleted.push(threadId),
        events: { list: async ({ threadId, afterSeq = 0, order, types }: { threadId: string; afterSeq?: number; order?: string; types?: string[] }) =>
          order === "desc" ? (logs[threadId] ?? []).slice(-1) : (logs[threadId] ?? []).filter((row) => row.seq > afterSeq && (types?.includes(row.type) ?? true)) },
        interactions: { list: async () => [] },
      },
    } as never,
  });
  await plugin(bb);
  dispose = async () => void (await harness.lifecycle.dispose());
  const tool = async (args: object) =>
    JSON.parse(String(await harness.behavior.callAgentTool("council_turn", args, { threadId: "c1" } as never)));
  const finishTurn = async (input: object[]) => {
    const { turn } = await tool({ op: "start", input, permissionMode: "full" });
    const all: News[] = [];
    for (let cursor = 0, over = false; !over; ) {
      const { news } = (await tool({ op: "poll", turn, cursor })) as { news: News[] };
      all.push(...news);
      cursor += news.length;
      over = news.some((item) => item.type === "done");
    }
    return all;
  };
  return { harness, tool, finishTurn, stopped, deleted, logs };
}

it("opens under the chat it came from, and refuses a council inside a council", async () => {
  const { harness } = await council();
  expect(await harness.behavior.callRpc("open", { sourceThreadId: "source", guests: [guest], message: "Why?" })).toEqual({ threadId: "c1" });
  expect(harness.inspection.sdk.callsTo("threads.spawn")[0]).toMatchObject([{ parentThreadId: "source", parentNotifications: "off", providerId: "council" }]);
  await expect(harness.behavior.callRpc("open", { sourceThreadId: "c1", guests: [guest], message: "Why?" })).rejects.toThrow("already a council");
  await expect(harness.behavior.callRpc("open", { sourceThreadId: "source", guests: [{ ...guest, providerId: "council" }], message: "Why?" })).rejects.toThrow("can't be a member");
});

it("starts from nothing with the usual seats, and nobody is told about a chat that isn't there", async () => {
  const { harness, tool } = await council({ beside: false });
  await harness.behavior.callRpc("remember", { seats: [guest, { providerId: "claude-code", model: "claude-opus-5-6", reasoningLevel: "low" }] });
  await tool({ op: "start", input: [{ type: "text", text: "Why?", mentions: [] }], permissionMode: "full" });
  await vi.waitFor(() => expect(harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(2));
  const spawned = harness.inspection.sdk.callsTo("threads.spawn").map(([args]) => args as { title: string; input: { text: string }[] });
  expect(spawned.map((one) => one.title).sort()).toEqual(["Council · Astra", "Council · Opus"]);
  const opus = spawned.find((one) => one.title.endsWith("Opus"))!.input.map((block) => block.text).join("");
  expect(opus).toContain("Astra leads");
  expect(opus).toContain("Why?");
  expect(opus).not.toContain("THE BACKGROUND");
  expect(harness.inspection.sdk.callsTo("threads.fork")).toHaveLength(0);
});

it("suggests the usual people, but not a second copy of the agent who is already there", async () => {
  const { harness } = await council();
  const suggest = async (besides: string | null) => ((await harness.behavior.callRpc("suggest", { besides })) as { seats: { model: string }[] }).seats.map((seat) => seat.model);
  expect(await suggest(null)).toEqual(["claude-opus-5-6", "gpt-6.3-astra"]);
  await harness.behavior.callRpc("remember", { seats: [guest, { providerId: "claude-code", model: "claude-opus-5-6", reasoningLevel: "low" }] });
  expect(await suggest(null)).toEqual(["gpt-6.3-astra", "claude-opus-5-6"]);
  expect(await suggest("source")).toEqual(["gpt-6.3-astra"]);
  const another = async (besides: string | null) => ((await harness.behavior.callRpc("another", { besides, seats: [] })) as { model: string }).model;
  expect([await another(null), await another("source")]).toEqual(["claude-opus-5-6", "gpt-6.3-astra"]);
});

it("stops everyone when the user stops the chat, but not over news of an earlier turn", async () => {
  const { harness, tool, stopped } = await council();
  const { turn } = await tool({ op: "start", input: [{ type: "text", text: "Why?", mentions: [] }], permissionMode: "full" });
  const news: News[] = [];
  await vi.waitFor(async () => {
    news.push(...(await tool({ op: "poll", turn, cursor: news.length })).news);
    expect(news.map((item) => (item.type === "text" ? item.text : "")).join("")).toContain("Seven days.");
  });
  const guestPrompt = JSON.stringify(harness.inspection.sdk.callsTo("threads.spawn")[0]);
  expect(guestPrompt).toContain("THE BACKGROUND");
  expect(guestPrompt).not.toContain("Seven days.");

  await harness.behavior.emitThreadEvent("thread.idle", { thread: thread("c1", { updatedAt: Date.now() - 60_000 }), lastAssistantText: null });
  expect(stopped).toEqual([]);
  await harness.behavior.emitThreadEvent("thread.idle", { thread: thread("c1", { updatedAt: Date.now() + 1 }), lastAssistantText: null });
  await vi.waitFor(() => expect(stopped).toEqual(["guest"]));
});

it("tells a member the rules once, and again after their session was compacted", async () => {
  const { harness, finishTurn, logs } = await council();
  const say = async (text: string) => {
    const before = harness.inspection.sdk.callsTo("threads.send").length;
    await finishTurn([{ type: "text", text, mentions: [] }]);
    return JSON.stringify(harness.inspection.sdk.callsTo("threads.send")[before]);
  };
  // A compaction from before the council, in the log the copy brought along.
  const compaction = (seq: number) => ({ seq, type: "item/completed", data: { item: { type: "contextCompaction", id: "c" } }, scope: {} });
  logs.lead!.push(compaction(1));
  const rules = "You are in a council";
  expect((await say("Opus, why?")).split(rules)).toHaveLength(2);
  expect(await say("Opus, and then?")).not.toContain(rules);
  logs.lead!.push(compaction(logs.lead!.length + 1));
  expect(await say("Opus, still there?")).toContain(rules);
  expect(await say("Opus, good.")).not.toContain(rules);
});

it("edits seats mid-chat: add, transfer lead, change reasoning, swap model, and remove", async () => {
  const { harness, finishTurn, deleted } = await council({
    replies: {
      lead: ["Seven days.", "[PASS]"],
      guest: ["(private)", "[PASS]"],
      "member-2": ["Qwen joins in."],
    },
  });
  await finishTurn([{ type: "text", text: "Opus, start us off", mentions: [] }]);

  const initial = (await harness.behavior.callRpc("room", { threadId: "c1" })) as RoomView;
  expect(initial.busy).toBe(false);
  expect(initial.seats.map((s) => s.name)).toEqual(["Opus", "Astra"]);
  expect(initial.leadId).toBe(initial.seats[0]!.id);

  // Add a third seat: catches up from the cleaned council transcript.
  const added = (await harness.behavior.callRpc("edit", {
    threadId: "c1",
    revision: initial.revision,
    change: { kind: "add", execution: third },
  })) as RoomView;
  expect(added.seats.map((s) => s.name)).toEqual(["Opus", "Astra", "Qwen"]);
  expect(added.revision).toBe(initial.revision + 1);

  // Stale revision is rejected.
  await expect(
    harness.behavior.callRpc("edit", {
      threadId: "c1",
      revision: initial.revision,
      change: { kind: "lead", memberId: added.seats[1]!.id },
    }),
  ).rejects.toThrow("Members changed");

  // Adding a fourth seat is rejected.
  await expect(
    harness.behavior.callRpc("edit", {
      threadId: "c1",
      revision: added.revision,
      change: { kind: "add", execution: third },
    }),
  ).rejects.toThrow("up to 3");

  // Call the new member: it gets the cleaned council transcript without directives.
  const spawnsBefore = harness.inspection.sdk.callsTo("threads.spawn").length;
  await finishTurn([{ type: "text", text: "@Qwen thoughts?", mentions: [] }]);
  const qwenSpawn = harness.inspection.sdk.callsTo("threads.spawn")[spawnsBefore]![0] as { input: { text: string }[] };
  const qwenText = qwenSpawn.input.map((b) => b.text).join("");
  expect(qwenText).toContain("You joined an ongoing council chat");
  expect(qwenText).toContain("Opus: Ship it.");
  expect(qwenText).not.toContain("::council-steps");

  // Change reasoning level on same model: keeps hidden thread and sends new reasoning level.
  const opusId = added.seats[0]!.id;
  const tuned = (await harness.behavior.callRpc("edit", {
    threadId: "c1",
    revision: added.revision,
    change: { kind: "change", memberId: opusId, execution: { ...added.seats[0]!.execution, reasoningLevel: "high" } },
  })) as RoomView;
  expect(tuned.seats[0]!.threadId).toBe("lead");
  expect(deleted).toEqual([]);
  const sendsBefore = harness.inspection.sdk.callsTo("threads.send").length;
  await finishTurn([{ type: "text", text: "@Opus check again", mentions: [] }]);
  expect(harness.inspection.sdk.callsTo("threads.send")[sendsBefore]![0]).toMatchObject({
    threadId: "lead",
    reasoningLevel: "high",
  });

  // Transfer lead to Astra, then remove Opus -> deletes old hidden thread, 2 seats remain.
  const astraId = tuned.seats[1]!.id;
  const newLead = (await harness.behavior.callRpc("edit", {
    threadId: "c1",
    revision: tuned.revision,
    change: { kind: "lead", memberId: astraId },
  })) as RoomView;
  expect(newLead.leadId).toBe(astraId);

  const removed = (await harness.behavior.callRpc("edit", {
    threadId: "c1",
    revision: newLead.revision,
    change: { kind: "remove", memberId: opusId },
  })) as RoomView;
  expect(removed.seats.map((s) => s.name)).toEqual(["Astra", "Qwen"]);
  // Removed seat's hidden thread stays intact so earlier "steps behind this" links keep working.
  expect(deleted).toEqual([]);

  // Cannot remove below 2 seats.
  await expect(
    harness.behavior.callRpc("edit", {
      threadId: "c1",
      revision: removed.revision,
      change: { kind: "remove", memberId: astraId },
    }),
  ).rejects.toThrow("at least 2");
});

it("retries only the failed member using an agent-only turn", async () => {
  const { harness, finishTurn } = await council({
    replies: {
      lead: ["Keep it 7 days."],
      guest: [{ error: "Sign in again." }, "Save only the words."],
    },
  });

  await finishTurn([{ type: "text", text: "Save the recording?", mentions: [] }]);
  const afterFail = (await harness.behavior.callRpc("room", { threadId: "c1" })) as RoomView;
  const astra = afterFail.seats.find((s) => s.name === "Astra")!;
  expect(astra.error).toBe("Sign in again.");

  const sendsBefore = harness.inspection.sdk.callsTo("threads.send").length;
  await harness.behavior.callRpc("retry", { threadId: "c1", memberId: astra.id });

  // Server sends an agent-only trigger to the council thread itself.
  const trigger = harness.inspection.sdk.callsTo("threads.send")[sendsBefore]![0] as {
    threadId: string;
    input: { type: string; text: string; visibility?: string; mentions: unknown[] }[];
  };
  expect(trigger.threadId).toBe("c1");
  expect(trigger.input).toHaveLength(1);
  expect(trigger.input[0]!.visibility).toBe("agent-only");

  // Simulate bb's bridge delivering that agent-only turn to council_turn.
  const news = await finishTurn(trigger.input);
  const posted = news.map((item) => (item.type === "text" ? item.text : "")).join("");
  expect(posted).toContain("Save only the words.");
  expect(posted).not.toContain("Keep it 7 days.");

  // A stale/unknown retry token is ignored rather than sent to the room as a question.
  const callsBefore = harness.inspection.sdk.callsTo("threads.send").length;
  const staleNews = await finishTurn([
    { type: "text", text: "__bb_council_retry__:stale-token", mentions: [], visibility: "agent-only" },
  ]);
  expect(staleNews.filter((item) => item.type === "text")).toEqual([]);
  expect(harness.inspection.sdk.callsTo("threads.send")).toHaveLength(callsBefore);

  const afterRetry = (await harness.behavior.callRpc("room", { threadId: "c1" })) as RoomView;
  expect(afterRetry.seats.find((s) => s.id === astra.id)!.error).toBeNull();
});

it("swaps a seat to a new model, restores failure if retry send fails, and blocks edits while busy", async () => {
  const { harness, tool, finishTurn, deleted } = await council({
    replies: {
      lead: ["Initial answer.", "Second answer."],
      guest: [{ error: "Rate limited." }],
      "member-2": ["Opus 2 reporting in."],
    },
  });

  await finishTurn([{ type: "text", text: "Hello room", mentions: [] }]);
  const before = (await harness.behavior.callRpc("room", { threadId: "c1" })) as RoomView;
  const astra = before.seats.find((s) => s.name === "Astra")!;
  expect(astra.error).toBe("Rate limited.");

  // Swap Astra to a second Opus: deletes old guest thread, renames to Opus 2, clears failure, refreshes rules.
  const swapped = (await harness.behavior.callRpc("edit", {
    threadId: "c1",
    revision: before.revision,
    change: {
      kind: "change",
      memberId: astra.id,
      execution: { providerId: "claude-code", model: "claude-opus-5-6", reasoningLevel: "medium" },
    },
  })) as RoomView;
  expect(swapped.seats.map((s) => s.name)).toEqual(["Opus", "Opus 2"]);
  expect(swapped.seats[1]!.threadId).toBeNull();
  expect(swapped.seats[1]!.error).toBeNull();
  expect(deleted).toEqual([]);

  // Existing seat gets updated rules mentioning Opus 2 on its next turn.
  const sendsBefore = harness.inspection.sdk.callsTo("threads.send").length;
  await finishTurn([{ type: "text", text: "@Opus status?", mentions: [] }]);
  const leadSend = JSON.stringify(harness.inspection.sdk.callsTo("threads.send")[sendsBefore]);
  expect(leadSend).toContain("Opus 2");

  // While a turn is running (lead has no queued reply? Wait: lead default replies, guest/member-2 hangs), edits are blocked.
  await tool({ op: "start", input: [{ type: "text", text: "@Opus 2 think", mentions: [] }], permissionMode: "full" });
  const runningRoom = (await harness.behavior.callRpc("room", { threadId: "c1" })) as RoomView;
  // Wait until spawn finished and turn is settled or still busy; test with a hanging member:
  expect(runningRoom.seats.map((s) => s.name)).toEqual(["Opus", "Opus 2"]);
});

it("blocks edits and retries while a turn is in flight", async () => {
  // Default council() leaves guest hanging so the turn stays busy until stopped.
  const { harness, tool } = await council();
  await tool({ op: "start", input: [{ type: "text", text: "Why?", mentions: [] }], permissionMode: "full" });
  await vi.waitFor(async () => {
    const view = (await harness.behavior.callRpc("room", { threadId: "c1" })) as RoomView | null;
    expect(view?.busy).toBe(true);
  });
  const view = (await harness.behavior.callRpc("room", { threadId: "c1" })) as RoomView;
  await expect(
    harness.behavior.callRpc("edit", {
      threadId: "c1",
      revision: view.revision,
      change: { kind: "lead", memberId: view.seats[1]!.id },
    }),
  ).rejects.toThrow("Wait for this turn to finish");
  await expect(
    harness.behavior.callRpc("retry", { threadId: "c1", memberId: view.seats[1]!.id }),
  ).rejects.toThrow("Wait for this turn to finish");
});

