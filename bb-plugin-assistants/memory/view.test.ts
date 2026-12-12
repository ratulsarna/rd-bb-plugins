import { makePluginAgentConfigurationContext } from "@get-bb/plugin-sdk/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import plugin from "../server";
import { IDENTITY, settle, world } from "./world";

const worlds: Array<ReturnType<typeof world>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const w of worlds.splice(0)) await w.dispose();
});

describe("bb assistants memory view", () => {
  it("keeps one log through Claude → Codex → Claude, without feeding the snapshot back into it", async () => {
    const w = world();
    worlds.push(w);
    plugin(w.bb);
    await settle();
    const { runCli, resolveAgentConfiguration } = w.harness.behavior;
    const instructions = async (id: string, pluginId: string | null = null) =>
      (await resolveAgentConfiguration(makePluginAgentConfigurationContext({
        project: { name: "Assistants" }, thread: { id, parentThreadId: null },
        provider: { id: "codex" }, origin: { pluginId },
      }))).instructions;
    const bind = async (action: string, id: string) =>
      expect(await runCli(["memory", action, id])).toMatchObject({ exitCode: 0 });
    w.thread("thr_codex", { providerId: "codex" });
    w.say("thr_main", "before switch");
    await bind("on", "thr_main");
    expect(await runCli(["memory", "on", "thr_codex"])).toMatchObject({ exitCode: 1 });
    expect(await instructions("thr_codex")).toBeFalsy();
    await bind("off", "thr_main");
    w.failures.files = new Error("Codex should not need Claude settings");
    await bind("on", "thr_codex");
    expect(await instructions("thr_codex")).toContain('"$BB_CLI" assistants memory view --home "$PWD"');
    expect(await instructions("thr_codex", "side-chat")).toBeFalsy();
    expect(await instructions("thr_helper")).toBeFalsy();
    const view = async (threadId: string) =>
      (await runCli(["memory", "view", "--home", w.home], { threadId })).stdout;
    expect(await view("thr_main")).toBe("");
    const snapshot = await view("thr_codex");
    expect(snapshot).toContain("before switch");
    w.emit("thr_codex", "item/completed", { item: {
      type: "commandExecution", command: `/bin/bash -lc '"$BB_CLI" assistants memory view --home "$PWD"'`,
      exitCode: 0, aggregatedOutput: snapshot,
    } });
    w.reply("thr_codex", "after switch");
    w.emit("thr_codex", "item/completed", { item: { type: "contextCompaction" } });
    expect(await view("thr_codex")).toContain("0+1|user: before switch\n1+1|unii: after switch\n</chat>");
    await bind("off", "thr_codex");
    expect(await instructions("thr_codex")).toBeFalsy();
    delete w.failures.files;
    await bind("on", "thr_main");
    expect(await view("thr_main")).toContain("0+1|user: before switch\n1+1|unii: after switch\n</chat>");
  });

  it("gives the snapshot to the assistant's main chat in its home only, never to a helper or a nested run", async () => {
    const w = world();
    worlds.push(w);
    plugin(w.bb);
    await settle();
    const view = (threadId?: string, home = w.home) => w.harness.behavior.runCli(["memory", "view", "--home", home], threadId === undefined ? {} : { threadId });
    w.say("thr_main", "hello");
    expect(await view("thr_main")).toMatchObject({ exitCode: 0, stdout: "" });

    expect(await w.harness.behavior.runCli(["memory", "on", "thr_main"])).toMatchObject({ exitCode: 0 });
    w.thread("thr_helper", { parentThreadId: "thr_main" });
    w.thread("thr_homeless", { environmentId: null });
    await vi.waitFor(async () => expect((await view("thr_main")).stdout).toMatch(/<chat>\n0\+1\|user: hello\n<\/chat>/));
    const { stdout } = await view("thr_main");
    expect(stdout).toMatch(/snapshot of thread thr_main .* covers its first\n1 messages/s);
    expect(stdout).not.toMatch(/Carry on/);
    for (const caller of ["thr_helper", "thr_homeless", undefined]) {
      expect(await view(caller)).toMatchObject({ exitCode: 0, stdout: "" });
    }
    // A `claude` the main chat starts in another folder inherits its thread id, not its home.
    expect(await view("thr_main", "/home/someone/Developer/repo")).toMatchObject({ exitCode: 0, stdout: "" });
  });

  it("marks the exact missing range, preserves recall and returns to a complete view after a backlog", async () => {
    const w = world();
    worlds.push(w);
    const svc = w.service();
    svc.configure({ ...svc.settings, summariesPaused: true });
    await svc.on("thr_main");
    const chat = svc.chat(IDENTITY);
    const finishSummaries = () => {
      for (let job = chat.take(); job; job = chat.take()) chat.done(job.ref, "older decision ".padEnd(320, "x"));
    };
    for (let i = 0; i < 430; i++) w.say("thr_main", `old ${i}`.padEnd(320, "x"));
    await svc.catchUp(IDENTITY, "thr_main");
    finishSummaries();
    await svc.snapshot(IDENTITY, "thr_main");
    const old = chat.viewLines()[0];
    expect(old).toContain("older decision");
    for (let i = 430; i < 1050; i++) w.say("thr_main", `message ${i} ${"🌱".repeat(110)}`);
    const long = `latest request\n${"🚌".repeat(8000)}\nkeep the deadline`;
    w.say("thr_main", long);
    const partial = await svc.snapshot(IDENTITY, "thr_main");
    expect(Buffer.byteLength(partial)).toBeLessThanOrEqual(128_000);
    expect(partial).toContain("Partial memory");
    expect(partial).not.toContain("covers its first");
    expect(partial).toContain(old);
    expect(partial).toMatch(/1050\+1\|user: latest request .*excerpt.*keep the deadline\n<\/chat>\n$/);
    expect(partial).not.toContain("�");
    let next = 0;
    let end = -1;
    for (const line of partial.split("<chat>\n").at(-1)!.split("</chat>")[0].trimEnd().split("\n")) {
      const gap = /^\[Gap — messages (\d+) through (\d+) omitted/.exec(line);
      if (gap) {
        expect(Number(gap[1])).toBe(next);
        end = Number(gap[2]);
        expect(end).toBeGreaterThan(next);
        next = end + 1;
      } else {
        const [, id, count] = /^(\d+)\+(\d+)\|/.exec(line)!.map(Number);
        expect(id).toBe(next);
        next += count;
      }
    }
    expect(next).toBe(1051);
    expect(end).toBeGreaterThan(430);
    expect(svc.recall(IDENTITY, end, 1)).toBe(`user: message ${end} ${"🌱".repeat(110)}`);
    expect(svc.recall(IDENTITY, 1050, 1)).toBe(`user: ${long}`);
    finishSummaries();
    const complete = await svc.snapshot(IDENTITY, "thr_main");
    expect(complete).toContain("1051 messages. It replaces any earlier snapshot.");
    expect(complete).not.toMatch(/Partial memory|\[Gap|excerpt/);
    expect(svc.recall(IDENTITY, 1050, 1)).toBe(`user: ${long}`);
  });
});
