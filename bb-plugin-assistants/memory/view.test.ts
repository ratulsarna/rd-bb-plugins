import type { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { makePluginAgentConfigurationContext } from "@get-bb/plugin-sdk/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import plugin from "../server";
import { IDENTITY, settle, world } from "./world";

/** `claude -p` that never answers, until killed: summaries stall. */
const hanging = (() => {
  const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() }) as any;
  child.stdin = Object.assign(new EventEmitter(), { end: () => {} });
  child.kill = () => setImmediate(() => child.emit("close", null, "SIGKILL"));
  return child;
}) as unknown as typeof spawn;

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

  it("refuses a snapshot too big to read while summaries are stalled", async () => {
    const w = world();
    worlds.push(w);
    const svc = w.service({}, hanging);
    await svc.on("thr_main");
    for (let i = 0; i < 600; i++) w.say("thr_main", `${i} ${"x".repeat(300)}`);
    await expect(svc.snapshot(IDENTITY, "thr_main")).rejects.toThrow(/over 128000/);
  });
});
