import { makePluginAgentConfigurationContext } from "@get-bb/plugin-sdk/testing";
import { expect, it } from "vitest";
import { settle, world } from "../memory/world";
import plugin from "../server";

it("follows the opted-in manager's main chat across daily Oracles, never a fork or another manager", async () => {
  const w = world();
  try {
    plugin(w.bb);
    await settle();
    const { resolveAgentConfiguration, runCli, setSettings } = w.harness.behavior;
    const title = "ZZ-Test Oracle 2026-12-13";
    const resolve = async (parentThreadId: string, name = title, fork = false) =>
      (await resolveAgentConfiguration(makePluginAgentConfigurationContext({
        project: { name: "Assistants", id: "fleet" },
        thread: { id: "thr_oracle", title: name, parentThreadId },
        origin: { kind: fork ? "fork" : null, pluginId: null },
      }))).instructions;
    expect(await runCli(["memory", "on", "thr_main"])).toMatchObject({ exitCode: 0 });
    expect(await resolve("thr_main")).toBeFalsy();
    await setSettings({ shortOracleReports: "another, ZZ-Test" });
    expect(await resolve("thr_main")).toContain("bb assistants report-link");
    expect(await resolve("thr_main", "ZZ-Test Oracle 2026-12-14")).toContain("bb assistants report-link");
    expect(await resolve("thr_other")).toBeFalsy();
    expect(await resolve("thr_main", "Another Oracle 2026-12-13")).toBeFalsy();
    expect(await resolve("thr_main", title + " follow-up")).toBeFalsy();
    expect(await resolve("thr_main", title, true)).toBeFalsy();
    await setSettings({ shortOracleReports: "" });
    expect(await resolve("thr_main")).toBeFalsy();
  } finally {
    await w.dispose();
  }
});

it("links only the caller's just-posted review and falls back on a steer, new turn or nested reply", async () => {
  const w = world();
  try {
    plugin(w.bb);
    await settle();
    const threadId = "thr_oracle";
    const link = (...args: string[]) => w.harness.behavior.runCli(["report-link", ...args], { threadId });
    const post = () => w.reply(threadId, "Full review\nReview 11 🚌\n" + "evidence ".repeat(1500));
    const first = post();
    w.emit(threadId, "item/completed", { item: { type: "reasoning" } });
    w.reply("thr_other", "Full review\nUnrelated");
    expect(await link()).toMatchObject({ exitCode: 0, stdout: `@thread:${threadId}#msg=${first.seq}\n` });
    expect((await link("thr_other")).exitCode).toBe(1);
    w.say(threadId, "Actually, review this instead.");
    expect((await link()).exitCode).toBe(1);
    const next = post();
    expect((await link()).stdout).toBe(`@thread:${threadId}#msg=${next.seq}\n`);
    w.emit(threadId, "turn/completed", {});
    expect((await link()).exitCode).toBe(1);
    w.emit(threadId, "turn/started", {});
    post();
    w.emit(threadId, "item/completed", { item: { type: "agentMessage", parentToolCallId: "nested", text: "Full review\nWrong" } });
    expect((await link()).exitCode).toBe(1);
    w.reply(threadId, "Full review\n  ");
    expect((await link()).exitCode).toBe(1);
  } finally {
    await w.dispose();
  }
});
