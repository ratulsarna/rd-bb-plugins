import fs from "node:fs";
import { afterEach, expect, it } from "vitest";
import { makeMessageDispatchHookContext, makePluginAgentConfigurationContext } from "@get-bb/plugin-sdk/testing";
import plugin from "../server";
import { settle, world } from "./world";

const worlds: ReturnType<typeof world>[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.dispose();
});

async function setup() {
  const w = world();
  worlds.push(w);
  const { sdk, behavior } = w.harness;
  const swaps: { proof?: string; duringCheck?: () => Promise<void>; failVisibility?: boolean; failDraft?: boolean; loseMoveReply?: boolean } = {};
  const view = async (threadId: string) =>
    (await behavior.runCli(["memory", "view", "--home", w.home], { threadId })).stdout;
  const draft = [{ type: "text", text: "pick this up", mentions: [] }];
  const replace = (replaceThreadId = "thr_main", providerId = "codex") =>
    behavior.callRpc("createReplacementThread", {
      keepMemory: true, replaceThreadId, title: null, homePath: w.home, destinationHostId: "srv",
      request: { projectId: "fleet", providerId, model: "chosen", reasoningLevel: "high", permissionMode: "full",
        executionInputSources: {}, environment: null, input: draft },
    });
  w.say("thr_main", "the very first message");
  w.thread("helper", { parentThreadId: "thr_main", visibility: "hidden" });
  w.automations.set("daily", "thr_main");
  sdk.stub("providers.list", async () => [{ id: "claude-code", available: true }, { id: "codex", available: true }]);
  sdk.stub("hosts.directory", async ({ path }) => ({ directory: path, entries: [] }));
  sdk.stub("threads.spawn", async ({ providerId, visibility, prompt, input }) => {
    expect(input).toBeUndefined();
    expect(prompt).not.toContain("pick this up");
    const id = `thr_${providerId}`;
    w.queues.set(id, [{ id: "check" }]);
    return w.thread(id, { providerId, visibility, status: "pending" });
  });
  let output = "";
  sdk.stub("threads.queuedMessages.send", async ({ threadId }) => {
    const t = w.threads.get(threadId)!;
    const { instructions } = await behavior.resolveAgentConfiguration(makePluginAgentConfigurationContext({
      thread: { id: threadId, parentThreadId: null }, project: { name: "assistants" }, provider: { id: t.providerId },
    }));
    if (t.providerId === "codex") expect(instructions).toContain("assistants memory view");
    else expect(fs.readFileSync(`${w.home}/.claude/settings.json`, "utf8")).toContain("bb-memory-session-start");
    const snapshot = await view(threadId);
    expect(snapshot).toContain("the very first message");
    if (t.providerId === "claude-code") {
      const compact = await behavior.runCli(["memory", "view", "--home", w.home, "--compact"], { threadId });
      expect(compact.stdout).toBe(snapshot);
    }
    expect(await view("helper")).toBe("");
    await swaps.duringCheck?.();
    output = swaps.proof ?? snapshot!.trim().split(" ").at(-1)!;
    t.status = "idle";
    w.queues.delete(threadId);
    return { ok: true, delivery: "sent" };
  });
  sdk.stub("threads.output", async () => ({ output }));
  sdk.stub("threads.update", async ({ threadId, ...patch }: { threadId: string; visibility?: string; parentThreadId?: string }) => {
    if (swaps.failVisibility && patch.visibility) throw new Error("visibility failed");
    const row = Object.assign(w.threads.get(threadId)!, patch);
    if (swaps.loseMoveReply && patch.parentThreadId === "thr_codex") throw new Error("connection dropped");
    return row;
  });
  const dispatch = (id: string) => w.harness.registrations.hooks["message.dispatch"]!(makeMessageDispatchHookContext({ thread: { id } }));
  sdk.stub("threads.send", async ({ threadId, input, sendAt }) => {
    expect(await dispatch(threadId)).toMatchObject({ action: "wait" });
    if (sendAt) {
      const row = { id: "copy", content: input, sendAt };
      w.queues.set(threadId, [row]);
      return { ok: true, delivery: "queued", queuedMessage: row };
    }
    if (swaps.failDraft) throw new Error("draft refused");
    expect(input).toEqual(draft);
    w.say(threadId, draft[0].text);
    return { ok: true, delivery: "sent" };
  });
  sdk.stub("threads.queuedMessages.delete", async ({ threadId }) => { w.queues.delete(threadId); });
  plugin(w.bb);
  await settle();
  expect(await behavior.runCli(["memory", "on", "thr_main"])).toMatchObject({ exitCode: 0 });
  return { w, swaps, view, replace, dispatch };
}

it("hands one history, a hidden helper and a scheduled job to Codex and back to Claude", async () => {
  const { w, view, replace } = await setup();
  w.emit("thr_codex", "item/completed", { item: { type: "contextCompaction" } });
  expect(await replace()).toEqual({ newThreadId: "thr_codex" });
  expect(await view("thr_main")).toBe("");
  expect(w.threads.get("thr_main")!.archivedAt).not.toBeNull();
  expect(w.threads.get("helper")).toMatchObject({ archivedAt: null, parentThreadId: "thr_codex" });
  expect(w.automations.get("daily")).toBe("thr_codex");
  w.reply("thr_codex", "answer from Codex");
  expect(await replace("thr_codex", "claude-code")).toEqual({ newThreadId: "thr_claude-code" });
  expect(w.threads.get("helper")).toMatchObject({ archivedAt: null, parentThreadId: "thr_claude-code" });
  expect(w.automations.get("daily")).toBe("thr_claude-code");
  expect(await view("thr_codex")).toBe("");
  expect(await view("thr_claude-code")).toContain("0+1|user: the very first message\n1+1|user: pick this up\n2+1|unii: answer from Codex\n3+1|user: pick this up");
});

it.each(["missing proof", "new message", "lost move reply", "after reparenting"])("keeps the old chat and the draft on failure (%s)", async (failure) => {
  const { w, swaps, view, replace } = await setup();
  if (failure === "missing proof") swaps.proof = "I think I've got it";
  if (failure === "new message") swaps.duringCheck = async () => { w.say("thr_main", "one more thing"); };
  if (failure === "lost move reply") swaps.loseMoveReply = true;
  if (failure === "after reparenting") swaps.failVisibility = true;
  await expect(replace()).rejects.toThrow(/confirm|received new work|visibility failed|connection dropped/);
  expect(w.threads.get("thr_main")!.archivedAt).toBeNull();
  expect(w.threads.get("helper")).toMatchObject({ archivedAt: null, parentThreadId: "thr_main" });
  expect(w.automations.get("daily")).toBe("thr_main");
  expect(await view("thr_main")).toContain(failure === "new message" ? "one more thing" : "the very first message");
  expect(await view("thr_codex")).toBe("");
  expect(w.harness.sdk.callsTo("threads.send")).toHaveLength(0);
});

it("allows a partial session read but refuses to transfer the chat on that evidence", async () => {
  const { w, view, replace } = await setup();
  await w.harness.behavior.setSettings({ summariesPaused: true });
  for (let i = 0; i < 350; i++) w.say("thr_main", `entry ${i}`.padEnd(400, "x"));
  expect(await view("thr_main")).toContain("Partial memory");
  await expect(replace()).rejects.toThrow(/full recap/);
  expect(w.harness.sdk.callsTo("threads.spawn")).toHaveLength(0);
  expect(await view("thr_main")).toContain("the very first message");
});

it("prevents concurrent replacements and rejects a stale dialog after the switch", async () => {
  const { w, swaps, replace } = await setup();
  swaps.duringCheck = async () => { await expect(replace()).rejects.toThrow(/already switching/); };
  await replace();
  await expect(replace()).rejects.toThrow(/unarchived/);
  expect(w.harness.sdk.callsTo("threads.spawn")).toHaveLength(1);
});

it.each([true, false])("leaves exactly one scheduled reminder, including when draft delivery fails (%s)", async (fail) => {
  const { w, swaps, replace, dispatch } = await setup();
  const content = [{ type: "text", text: "check the report", mentions: [] }];
  const sendAt = Date.now() + 60_000;
  w.queues.set("thr_main", [{ id: "later", updatedAt: 1, initiator: "user", editable: true, payload: { kind: "inline" }, sendAt, content }]);
  swaps.failDraft = fail;
  if (fail) await expect(replace()).rejects.toThrow("draft refused");
  else await replace();
  expect(w.queues.get(fail ? "thr_main" : "thr_codex")).toMatchObject([{ content, sendAt }]);
  expect(w.queues.get(fail ? "thr_codex" : "thr_main")).toBeUndefined();
  expect(await dispatch("thr_main")).toMatchObject({ action: "proceed" });
  expect(await dispatch("thr_codex")).toMatchObject({ action: "proceed" });
});

it("refuses a busy helper, a waiting human message or an unsupported provider before spawning", async () => {
  const { w, replace } = await setup();
  w.threads.get("helper")!.status = "active";
  await expect(replace()).rejects.toThrow(/in a turn/);
  w.threads.get("helper")!.status = "idle";
  w.queues.set("thr_main", [{ initiator: "user", payload: { kind: "inline" }, editable: true, sendAt: null }]);
  await expect(replace()).rejects.toThrow(/messages waiting/);
  await expect(replace("thr_main", "pi")).rejects.toThrow(/Claude Code or Codex/);
  expect(w.harness.sdk.callsTo("threads.spawn")).toHaveLength(0);
});
