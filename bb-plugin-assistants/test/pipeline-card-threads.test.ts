import { afterEach, expect, it } from "vitest";
import plugin from "@/server";
import { IDENTITY, settle, world } from "@/memory/world";

const worlds: Array<ReturnType<typeof world>> = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.dispose();
});

async function loaded() {
  const w = world();
  worlds.push(w);
  plugin(w.bb);
  await settle();
  const cli = (argv: string[], caller?: string) =>
    w.harness.behavior.runCli(argv, caller === undefined ? {} : { threadId: caller });
  const mainOf = async () =>
    ((await w.harness.behavior.callRpc("assistantMemory", {})) as { rows: Array<{ identity: string; main: string | null }> })
      .rows.find((row) => row.identity === IDENTITY)?.main ?? null;
  return { w, cli, mainOf };
}

const REFUSED = { exitCode: 1, stderr: expect.stringMatching(/Pipeline card/) };

it("keeps a Pipeline card thread beside an assistant's chat out of its memory, its past chats and its replacement", async () => {
  const { w, cli, mainOf } = await loaded();
  w.thread("thr_card", { originPluginId: "pipeline", title: "Card 12" });

  expect(await cli(["memory", "on", "thr_card"])).toMatchObject(REFUSED);
  expect(await mainOf()).toBeNull();
  expect(await cli(["memory", "on", "thr_main"])).toMatchObject({ exitCode: 0 });

  // Named or calling, the card cannot change the home's memory.
  expect(await cli(["memory", "on", "thr_card"])).toMatchObject(REFUSED);
  expect(await cli(["memory", "off", "thr_card"])).toMatchObject(REFUSED);
  expect(await cli(["memory", "off", "thr_main"], "thr_card")).toMatchObject(REFUSED);
  expect(await cli(["memory", "status", "thr_main", "--clear"], "thr_card")).toMatchObject(REFUSED);
  expect(await cli(["memory", "rebuild", "thr_main", "0"], "thr_card")).toMatchObject(REFUSED);
  expect(await mainOf()).toBe("thr_main");
  // Reading stays open to it.
  expect(await cli(["memory", "status", "thr_main"], "thr_card")).toMatchObject({ exitCode: 0, stdout: expect.stringContaining("main: thr_main") });

  await expect(w.harness.behavior.callRpc("createReplacementThread", {
    replaceThreadId: "thr_card", title: null, destinationHostId: "srv", homePath: w.home,
    request: { projectId: "fleet", providerId: "claude-code", model: "m", reasoningLevel: "high", permissionMode: "full", executionInputSources: [], environment: null, input: ["go"] },
  })).rejects.toThrow(/Pipeline card/);
  expect(w.threads.get("thr_card")!.archivedAt).toBeNull();

  w.thread("thr_old", { archivedAt: 1_000 });
  w.thread("thr_card_done", { originPluginId: "pipeline", archivedAt: 2_000 });
  expect(await w.harness.behavior.callRpc("pastAssistantThreads", { threadId: "thr_main" }))
    .toMatchObject({ rows: [{ id: "thr_old" }] });

  // With its main chat archived, `memory on` takes any live chat of the home, but never the card.
  await w.bb.sdk.threads.archive({ threadId: "thr_main" });
  expect(await cli(["memory", "on", "thr_card"])).toMatchObject(REFUSED);
  expect(await mainOf()).toBe("thr_main");
});

it("binds no main chat in a home whose only root is a Pipeline card thread", async () => {
  const { w, cli, mainOf } = await loaded();
  w.thread("thr_main", { originPluginId: "pipeline", title: "Card 7" });

  expect(await cli(["memory", "on", "thr_main"])).toMatchObject(REFUSED);
  expect(await cli(["import", "thr_main", "thr_main"])).toMatchObject(REFUSED);
  expect(await mainOf()).toBeNull();
  await expect(w.harness.behavior.callRpc("assistantSeeds", { threadId: "thr_main" })).rejects.toThrow(/Pipeline card/);
});
