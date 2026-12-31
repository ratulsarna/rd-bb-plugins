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
  it("shortens only a confirmed Codex compaction and falls back to a recap after work, clear or startup", async () => {
    const w = world();
    worlds.push(w);
    plugin(w.bb);
    await settle();
    const { runCli } = w.harness.behavior;
    const id = "thr_main";
    w.thread(id, { providerId: "codex" });
    const view = async (...args: string[]) =>
      (await runCli(["memory", "view", "--home", w.home, ...args], { threadId: id })).stdout;
    const compact = () => w.emit(id, "item/completed", { item: { type: "contextCompaction" } });
    w.say(id, "Preserve the whole original");
    await runCli(["memory", "on", id]);
    expect(await view()).toContain("Preserve the whole original");
    compact();
    w.reply(id, "Checking memory");
    const brief = await view();
    expect(brief).toContain("memory search");
    expect(brief).toContain("</chat>");
    expect(brief).not.toContain("Preserve the whole original");
    expect(await view("--full")).toContain("Preserve the whole original");
    w.emit(id, "system/operation", { operation: "context_clear", status: "completed" });
    expect(await view()).toContain("Preserve the whole original");
    compact();
    w.emit(id, "thread/started", {});
    expect(await view()).toContain("Preserve the whole original");
    compact();
    w.emit(id, "item/completed", { item: { type: "commandExecution", command: "pwd", exitCode: 0 } });
    expect(await view()).toContain("Preserve the whole original");
    expect(w.actions).toEqual([]);
  });

  it("uses Claude's compact signal before bb logs the event, never a stale event on startup or a helper's signal", async () => {
    const w = world();
    worlds.push(w);
    plugin(w.bb);
    await settle();
    const { runCli } = w.harness.behavior;
    const view = async (threadId: string, ...flags: string[]) =>
      (await runCli(["memory", "view", "--home", w.home, ...flags], { threadId })).stdout;
    w.thread("helper", { parentThreadId: "thr_main" });
    w.say("thr_main", "Check with the owner first");
    await runCli(["memory", "on", "thr_main"]);
    expect(await view("helper", "--compact")).toBe("");
    const brief = await view("thr_main", "--compact");
    expect(brief).toContain("memory search");
    expect(brief).not.toContain("Check with the owner first");
    w.emit("thr_main", "item/completed", { item: { type: "contextCompaction" } });
    expect(await view("thr_main")).toContain("Check with the owner first");
    expect(await view("thr_main", "--full")).toContain("Check with the owner first");
  });

  it("finds earlier user decisions across a switch and pages past newer matches without including tool echoes", async () => {
    const w = world();
    worlds.push(w);
    plugin(w.bb);
    await settle();
    const { runCli, setSettings } = w.harness.behavior;
    await setSettings({ summariesPaused: true });
    const original = "x".repeat(3500) + " Hold #5168 until Q+A\nreview.";
    w.say("thr_main", original);
    for (let i = 0; i < 8; i++) w.say("thr_main", `Q+A for #5168 version ${i}`);
    w.say("thr_main", "Another #5168");
    w.emit("thr_main", "item/completed", { item: {
      type: "commandExecution", command: "cat results", aggregatedOutput: "Q+A #5168 echo", exitCode: 0,
    } });
    await runCli(["memory", "on", "thr_main"]);
    await runCli(["memory", "off", "thr_main"]);
    w.thread("thr_codex", { providerId: "codex" });
    await runCli(["memory", "on", "thr_codex"]);
    const query = (...args: string[]) => runCli(["memory", "search", ...args], { threadId: "thr_codex" });
    const first = await query("#5168 q+a", "--from", "user");
    expect(first.stdout).toContain("--before 1");
    expect(first.stdout).not.toMatch(/echo|Another|Hold/);
    expect(first.stdout!.indexOf("version 7")).toBeLessThan(first.stdout!.indexOf("version 0"));
    const older = await query("#5168 q+a", "--before", "1");
    expect(older.stdout).toContain("0 |");
    expect(older.stdout).toContain("Hold #5168 until Q+A review.");
    expect(older.stdout!.length).toBeLessThan(500);
    expect((await runCli(["recall", "0", "1"], { threadId: "thr_codex" })).stdout).toBe(`user: ${original}\n`);
    expect((await query("#5168", "--from", "echo")).stdout).toContain("Q+A #5168 echo");
    w.say("thr_codex", "Withdraw permission for #5168");
    expect((await query("#5168", "--from", "user")).stdout!.split("\n")[1]).toContain("Withdraw permission");
    for (const args of [[" "], ["q", "--before", "-1"], ["q", "--from", "users"], ["q", "--unknown"]])
      expect((await query(...args)).exitCode).toBe(1);
  });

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
    expect(await view("thr_codex")).toContain("memory search");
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
