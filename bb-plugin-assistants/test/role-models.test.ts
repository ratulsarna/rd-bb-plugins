import { it, expect } from "vitest";
import { makeMessageDispatchHookContext } from "@get-bb/plugin-sdk/testing";
import plugin from "@/server";
import { IDENTITY, world } from "@/memory/world";
import { serverApi } from "./server-fake";
import { modelSettings, roleChoices } from "@/lib/role-models";

it("keeps a pinned role across moves, and re-inherits after reset without losing a concurrent edit", async () => {
  const app = serverApi({
    projects: [{ id: "bots", name: "assistants", sources: [{ hostId: "x", path: "/x" }, { hostId: "y", path: "/y" }] }],
    threads: Object.fromEntries(["one", "two", "moved", "unknown"].map(id => [id, { id, projectId: "bots", environmentId: id }])),
    environments: {
      one: { hostId: "x", projectId: "bots", path: "/x/one" },
      moved: { hostId: "y", projectId: "bots", path: "/y/one" },
      two: { hostId: "x", projectId: "bots", path: "/x/two" },
      unknown: { hostId: "no-source", projectId: "bots", path: "/new/one" },
    },
  });
  const rpc = (method: string, input: unknown) => app.handlers[method](input as never);
  const forHome = async (threadId: string) => {
    const result = await app.cli(["models"], { threadId, signal: new AbortController().signal });
    if (result.exitCode) throw new Error(result.stderr);
    return roleChoices.parse(JSON.parse(result.stdout!));
  };
  const save = async (value: unknown) => modelSettings.parse(await rpc("saveAssistantModels", value));
  try {
    const initial = modelSettings.parse((await rpc("assistantModels", null) as { settings: unknown }).settings);
    const original = initial.defaults.workhorse;
    const pinned = await save({ ...initial, overrides: { "bots:one": { workhorse: original } } });
    app.restart();
    expect((await forHome("two")).workhorse).toEqual(original);
    const latest = await save({ ...pinned, defaults: { ...pinned.defaults,
      workhorse: { ...original, model: "new-default" }, first: { ...original, model: "new-reviewer" } } });
    await expect(save(pinned)).rejects.toThrow(/changed elsewhere/);
    expect(await forHome("moved")).toMatchObject({ workhorse: original, first: { model: "new-reviewer" } });
    expect(await forHome("two")).toEqual(latest.defaults);
    await expect(save({ ...latest, overrides: { "bots:two": { workhorse: { ...original, model: "bad|column" } } } })).rejects.toThrow();
    await expect(forHome("unknown")).rejects.toThrow(/unresolved/);
    const reset = await save({ ...latest, overrides: { "bots:one": {} } });
    expect(reset.overrides).toEqual({});
    expect(await forHome("one")).toEqual(latest.defaults);
  } finally {
    app.db.close();
  }
});

it("sets shared defaults and per-bot overrides from the CLI", async () => {
  const app = serverApi({
    projects: [{ id: "bots", name: "assistants", sources: [{ hostId: "x", path: "/x" }] }],
    threads: Object.fromEntries(["one", "two"].map(id => [id, { id, projectId: "bots", environmentId: id }])),
    environments: {
      one: { hostId: "x", projectId: "bots", path: "/x/one" },
      two: { hostId: "x", projectId: "bots", path: "/x/two" },
    },
  });
  const run = (argv: string[]) => app.cli(argv, { threadId: undefined, signal: new AbortController().signal });
  const forHome = async (threadId: string) => {
    const result = await run(["models", "--assistant", threadId]);
    if (result.exitCode) throw new Error(result.stderr);
    return roleChoices.parse(JSON.parse(result.stdout!));
  };
  try {
    const before = (await app.handlers.assistantModels(null as never)) as { settings: unknown };

    const shared = await run(["models", "set", "workhorse", "pi", "zai/new", "high", "--shared"]);
    expect(shared).toMatchObject({ exitCode: 0, stdout: expect.stringContaining("Shared default workhorse") });
    expect((await forHome("one")).workhorse).toEqual({ providerId: "pi", model: "zai/new", reasoningLevel: "high" });
    expect((await forHome("two")).workhorse).toEqual({ providerId: "pi", model: "zai/new", reasoningLevel: "high" });

    const pinned = await run(["models", "set", "first", "codex", "gpt-x", "medium", "priority", "--assistant", "one"]);
    expect(pinned).toMatchObject({ exitCode: 0, stdout: expect.stringContaining("bots:one") });
    expect((await forHome("one")).first).toEqual({ providerId: "codex", model: "gpt-x", reasoningLevel: "medium", serviceTier: "priority" });
    expect((await forHome("two")).first).toEqual(before.settings && (before.settings as { defaults: { first: unknown } }).defaults.first);

    await expect(app.handlers.saveAssistantModels({ ...modelSettings.parse(before.settings), revision: 0 } as never)).rejects.toThrow(/changed elsewhere/);
    app.restart();
    expect((await forHome("one")).first.model).toBe("gpt-x");

    const cleared = await run(["models", "use-default", "first", "--assistant", "one"]);
    expect(cleared).toMatchObject({ exitCode: 0, stdout: expect.stringContaining("Cleared first override for bots:one") });
    expect((await forHome("one")).first).toEqual((await forHome("two")).first);
    expect((await run(["models", "use-default", "first", "--assistant", "one"])).stdout).toContain("No first override");

    for (const argv of [
      ["models", "set", "workhorse", "pi", "m", "high"],
      ["models", "set", "workhorse", "pi", "m", "high", "--shared", "--assistant", "one"],
      ["models", "set", "nope", "pi", "m", "high", "--shared"],
      ["models", "set", "workhorse", "pi", "m", "High", "--shared"],
      ["models", "set", "workhorse", "pi", "m", "high", "bad tier", "--shared"],
      ["models", "use-default", "first"],
      ["models", "use-default", "first", "--shared"],
      ["models", "set", "workhorse", "pi", "m", "high", "--assistant", "missing"],
    ]) expect(await run(argv)).toMatchObject({ exitCode: 1 });
  } finally {
    app.db.close();
  }
});

it("reads a changed assistant override in the same chat while inheriting the latest reviewer", async () => {
  const w = world();
  try {
    plugin(w.bb);
    const api = w.harness.behavior;
    const read = () => api.runCli(["models"], { threadId: "thr_main" });
    const defaults = roleChoices.parse(JSON.parse((await read()).stdout!));
    const complex = { ...defaults.complex, model: "private-pick" };
    const first = { ...defaults.first, model: "shared-reviewer" };
    await api.callRpc("saveAssistantModels", {
      revision: 0, defaults: { ...defaults, first }, overrides: { [IDENTITY]: { complex } },
    });
    const updated = await read();
    expect(JSON.parse(updated.stdout!)).toEqual({ ...defaults, complex, first });
    expect(await api.runCli(["models", "--assistant", "thr_main", "--json"])).toEqual(updated);
    expect(await api.runCli(["models"])).toMatchObject({ exitCode: 1 });
  } finally {
    await w.dispose();
  }
});

it("follows helpers across projects and stops at Pipeline work even inside an assistant home", async () => {
  const w = world();
  try {
    plugin(w.bb);
    const { hooks, instructionProvider } = w.harness.registrations;
    const lead = w.thread("lead", { parentThreadId: "thr_main", originPluginId: "pipeline" });
    const helper = w.thread("helper", { projectId: "other", environmentId: "elsewhere", parentThreadId: "thr_main" });
    const nested = w.thread("nested", { ...helper, id: "nested", parentThreadId: helper.id });
    const instructions = async (thread: typeof helper) => {
      const project = { id: thread.projectId, name: thread.projectId === "fleet" ? "assistants" : "other" };
      await hooks["message.dispatch"]!(makeMessageDispatchHookContext({ thread, project }));
      return instructionProvider!({ threadId: thread.id, projectId: project.id });
    };
    expect(await instructions(w.threads.get("thr_main")!)).toContain("bb assistants models");
    expect(await instructions(nested)).toContain("bb assistants models");
    const read = (threadId: string) => w.harness.behavior.runCli(["models"], { threadId });
    expect(await read(nested.id)).toEqual(await read("thr_main"));
    nested.parentThreadId = lead.id;
    expect(await instructions(nested)).toBeNull();
    expect(await read(nested.id)).toMatchObject({ exitCode: 1 });
    expect(await instructions(w.thread("card", { originPluginId: "pipeline" }))).toBeNull();
  } finally {
    await w.dispose();
  }
});
