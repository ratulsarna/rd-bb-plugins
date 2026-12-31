import { describe, expect, it } from "vitest";
import { memberThreads } from "../src/member";

type Event = { type: string; data?: Record<string, unknown>; turn?: string };
type Sdk = Parameters<typeof memberThreads>[0];

/** A member's chat whose log grows by one batch per look. */
function chat(...batches: Event[][]) {
  let seq = 0;
  const log: Record<string, unknown>[] = [];
  const sdk = {
    threads: {
      events: {
        list: async ({ afterSeq }: { afterSeq: number }) => {
          for (const { type, data = {}, turn = "t1" } of batches.shift() ?? []) log.push({ seq: ++seq, type, data, scope: { turnId: turn } });
          return log.filter((row) => (row.seq as number) > afterSeq);
        },
      },
      interactions: { list: async () => [] },
      get: async () => ({ status: "active", queuedMessageCount: 0 }),
    },
  } as unknown as Sdk;
  const shown: string[] = [];
  const doing: string[] = [];
  const reply = (signal = new AbortController().signal) =>
    memberThreads(sdk).follow("thr", 0, {
      signal, permissionMode: "full", onText: (text) => void shown.push(text), onDoing: (what) => void doing.push(what),
    });
  return { reply, shown, doing };
}

const started: Event = { type: "turn/started" };
const done: Event = { type: "turn/completed", data: { status: "completed" } };
const message = (id: string, text: string, stage = "completed"): Event => ({ type: `item/${stage}`, data: { item: { type: "agentMessage", id, text } } });
const delta = (itemId: string, text: string): Event => ({ type: "item/agentMessage/delta", data: { itemId, delta: text } });
const command = (stage: string): Event => ({ type: `item/${stage}`, data: { item: { type: "commandExecution", id: "c" } } });

describe("following a member's turn", () => {
  it("shows streamed text once, and tells the answer from the talk before it", async () => {
    const it = chat(
      [started, message("a", "", "started"), delta("a", "Let me "), delta("a", "check."), message("a", "Let me check.")],
      [command("started"), command("completed")],
      [message("b", "", "started"), delta("b", "14 MB"), message("b", "14 MB an hour."), done],
    );
    expect(await it.reply()).toEqual({ text: "Let me check.\n\n14 MB an hour.", answer: "14 MB an hour.", steps: 1 });
    expect(it.shown.join("")).toBe("Let me check.\n\n14 MB an hour.");
    expect(it.doing).toEqual(["working"]);
  });

  it("handles an agent that sends its whole message at once", async () => {
    const it = chat([started, message("a", "All at once."), done]);
    expect((await it.reply()).answer).toBe("All at once.");
    expect(it.shown).toEqual(["All at once."]);
  });

  it("isn't fooled by a helper agent's messages or by its turn ending", async () => {
    const helper = message("h", "from the helper");
    (helper.data!.item as Record<string, unknown>).parentToolCallId = "x";
    const it = chat([started, helper, { ...done, turn: "t2" }], [message("a", "Mine."), done]);
    expect((await it.reply()).text).toBe("Mine.");
  });

  it("says why it failed", async () => {
    const it = chat([started, { type: "provider/error", data: { message: "Provider error", detail: "Sign in again." } }, { type: "turn/completed", data: { status: "failed" } }]);
    await expect(it.reply()).rejects.toThrow("Sign in again.");
  });

  it("lets go when stopped", async () => {
    const stop = new AbortController();
    const waiting = chat([started]).reply(stop.signal);
    stop.abort();
    await expect(waiting).rejects.toThrow("Stopped.");
  });
});
