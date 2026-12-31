// Modified for Ratul's Iris fork. See NOTICE.
// The whole plugin started against a fake bb: what agents are sent, which threads learn Iris, and
// the tools' answers.
import { describe, expect, it } from "vitest";
import plugin from "../server";
import { ownCallersOnly } from "../server/rpc";
import { fakeBb } from "./server-fake";

async function start(settings: Record<string, unknown> = {}) {
  const fake = fakeBb({ settings });
  fake.threads.set("thr_a", { id: "thr_a", projectId: "prj_1" });
  await plugin(fake.bb);
  const call = async (name: string, input: unknown, threadId: string | null = "thr_a") => (await fake.tools.get(name)?.execute(input, { threadId })) as { content: { text: string }[]; isError?: boolean };
  return { fake, call };
}

const context = (over: Record<string, unknown> = {}) => ({ thread: { id: "thr_a", parentThreadId: null }, origin: { pluginId: null }, pluginMetadata: {}, ...over });

describe("agent tools", () => {
  it("keeps agent ids and bb storage aligned across alternating fence languages", async () => {
    const { fake, call } = await start();
    const text = [
      '```iris-app', '<title>Plan</title>', '```',
      '```iris', '<state seats={2}/><Card title="Small"/>', '```',
      '```iris-react', 'export default () => null', '```',
      '```iris', '<state seats={6}/><Card title="Large"/>', '```',
    ].join("\n");
    fake.override("threads.eventsList", () => [{ type: "item/completed", data: { item: { type: "agentMessage", id: "plans", text } } }]);
    const message = "thr_a:assistant:kind:assistant|turn:turn-1|parent:root|item:plans";
    fake.kv.set(`state:${message}#iris-app#0`, { storage: { key: "sample" } });
    fake.kv.set(`state:${message}#iris#0`, { seats: 3 });
    const list = await call("iris_cards", {});
    expect(list.content[0].text).toContain('plans#1) "Small" (iris): {"seats":3}');
    const set = await call("iris_card_set", { card: "plans#3", values: { seats: 9 } });
    expect(set.isError).toBeUndefined();
    expect(fake.published).toContainEqual({ channel: "iris-card-state", payload: { threadId: "thr_a", item: "item:plans#iris#1" } });
    const states = await fake.rpc.get("state_get")!({ keys: ["iris#0", "iris#1", "iris-app#0", "iris-react#0"].map((suffix) => `${message}#${suffix}`) });
    expect(states).toEqual([{ seats: 3 }, { seats: 9 }, { storage: { key: "sample" } }, null]);
  });

  it("keeps the first position and latest text when a message completes twice", async () => {
    const { fake, call } = await start();
    const completed = (id: string, title: string) => ({
      type: "item/completed",
      data: { item: { type: "agentMessage", id, text: ["```iris", `<state n={1}/><Card title="${title}"/>`, "```"].join("\n") } },
    });
    fake.override("threads.eventsList", () => [completed("a", "Revised"), completed("b", "Second"), completed("a", "First")]);
    const result = await call("iris_card_set", { card: 1, values: { n: 2 } });
    expect(result.content[0].text).toContain('card #1 "Revised"');
    expect(fake.published).toContainEqual({ channel: "iris-card-state", payload: { threadId: "thr_a", item: "item:a#iris#0" } });
  });

  it("looks past a full page of document previews for the last saved card", async () => {
    const { fake, call } = await start();
    const row = (id: number, language: string, content: string) => ({
      seq: id, type: "item/completed", data: { item: { type: "agentMessage", id: String(id), text: ["```" + language, content, "```"].join("\n") } },
    });
    fake.override("threads.eventsList", ({ beforeSeq }: { beforeSeq?: string }) => beforeSeq
      ? [row(1, "iris", '<Card title="Estimate" />')]
      : Array.from({ length: 100 }, (_, k) => row(101 - k, k % 2 ? "inline-vis" : "iris-preview", "<p>Report</p>")));
    fake.kv.set("state:thr_a:assistant:kind:assistant|turn:turn-1|parent:root|item:1#iris#0", { seats: 12 });
    const list = await call("iris_cards", {});
    expect(list.content[0].text).toContain("Estimate");
    expect(list.content[0].text).toContain("12");
    expect(list.content[0].text).not.toContain("Report");
  });

  it("keeps every tool's definition small: what models read in every session", async () => {
    const { fake } = await start();
    const size = (t: { name: string; description: string; parameters: unknown }) => JSON.stringify({ name: t.name, description: t.description, inputSchema: t.parameters }).length;
    const all = [...fake.tools.values()];
    expect(all.map((t) => t.name).sort()).toEqual(["iris_ask", "iris_card_set", "iris_cards", "iris_check", "iris_docs", "iris_examples", "iris_pin", "iris_pins", "iris_status", "iris_unpin"]);
    // 5,765 bytes before; bounds and enums are checked when a tool runs, not sent with it.
    // iris_status added about 550 bytes, the least a tool with seven fields takes.
    expect(all.reduce((n, t) => n + size(t), 0)).toBeLessThan(3_600);
    expect(size(fake.tools.get("iris_status") as never)).toBeLessThan(560);
    expect(size(fake.tools.get("iris_pin") as never)).toBeLessThan(620);
    expect(JSON.stringify(fake.tools.get("iris_examples")?.parameters)).not.toContain("enum");
    for (const t of all) expect(JSON.stringify(t.parameters), t.name).not.toMatch(/"(minLength|maxLength|minItems|maxItems)"/);
  });

  it("reports errors as tool errors from a structured result, not by searching the text", async () => {
    const { call } = await start();
    expect((await call("iris_check", { source: '<Card title="Ok"><Text>Fine</Text></Card>' })).isError).toBeUndefined();
    const bad = await call("iris_check", { source: "<Card><Nope /></Card>" });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain("Nope");
    // Prose that starts a line with "Error" shows in the outline as it is: still no error.
    const prose = await call("iris_check", { source: 'Error rates are flat this week.\n<Card title="t"><Text>x</Text></Card>' });
    expect(prose.content[0].text).toContain("\nError rates are flat");
    expect(prose.isError).toBeUndefined();
  });

  it("validates input with zod and names the bad field", async () => {
    const { call } = await start();
    const r = await call("iris_docs", { components: [] });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("components");
  });

  it("accepts a picker that reads files: its loads stay pending instead of failing the check", async () => {
    const { call } = await start();
    const source = '<state pick="a" />\n<let a={load("$BB_THREAD_STORAGE/a.json")} />\n<let b={load("$BB_THREAD_STORAGE/b.json")} />\n<Radio bind="pick" options={["a", "b"]} />\n<Submit />';
    const r = await call("iris_ask", { title: "Which?", source });
    expect(r.isError).toBeUndefined();
    expect(r.content[0].text).toContain("submitted");
  });

  it("matches example families without regard to case and names unknown ones", async () => {
    const { call } = await start();
    const r = await call("iris_examples", { families: ["planning", "Nonsense"] });
    expect(r.isError).toBeUndefined();
    expect(r.content[0].text).toContain("Not a family: Nonsense");
    expect((await call("iris_examples", { families: ["Nonsense"] })).isError).toBe(true);
  });
});

describe("which threads learn Iris", () => {
  it("includes the code-work section when eager guidance is selected", async () => {
    const { fake } = await start({ stance: "eager" });
    const top = fake.configure?.(context());
    expect(top?.tools).toContain("iris_check");
    expect(top?.instructions).toContain("# Iris for code work");
  });

  it("gives agent-spawned threads the report set unless the workers setting says otherwise, applied without a reload", async () => {
    const { fake } = await start();
    const child = context({ thread: { id: "thr_b", parentThreadId: "thr_a" } });
    expect(fake.configure?.(child)?.tools).toEqual(["iris_check", "iris_docs"]);
    for (const fn of fake.settingsListeners) fn({ workers: "full", rollout: "everywhere", skipPlugins: "", webLookups: true, stance: "eager" }, {});
    expect(fake.configure?.(child)?.tools).toContain("iris_pin");
    for (const fn of fake.settingsListeners) fn({ workers: "off", rollout: "everywhere", skipPlugins: "", webLookups: true, stance: "eager" }, {});
    expect(fake.configure?.(child)).toEqual({ tools: [], skills: [] });
  });

  it("follows the rollout and skipped plugins settings when they change", async () => {
    const { fake } = await start();
    for (const fn of fake.settingsListeners) fn({ workers: "reports", rollout: "trial", skipPlugins: "", webLookups: true, stance: "eager" }, {});
    expect(fake.configure?.(context())?.tools).toEqual([]);
    expect(fake.configure?.(context({ pluginMetadata: { iris: "trial" } }))?.tools).toContain("iris_check");
    for (const fn of fake.settingsListeners) fn({ workers: "reports", rollout: "everywhere", skipPlugins: "helper, other", webLookups: true, stance: "eager" }, {});
    expect(fake.configure?.(context({ origin: { pluginId: "helper" } }))?.tools).toEqual([]);
  });

  it("registers no tools in a dev instance", async () => {
    const fake = fakeBb({ pluginId: "bb-plugin-iris-dev-x" });
    await plugin(fake.bb);
    expect(fake.tools.size).toBe(0);
    expect(fake.configure).toBeNull();
  });
});

describe("internal RPCs", () => {
  it("answer clients and Iris itself, and refuse other plugins", async () => {
    const guarded = ownCallersOnly("iris", { ping: (_input: never, _ctx: never) => "pong" });
    expect(guarded.ping(undefined as never, { experimental_caller: { kind: "client" } } as never)).toBe("pong");
    expect(guarded.ping(undefined as never, { experimental_caller: { kind: "plugin", pluginId: "iris" } } as never)).toBe("pong");
    expect(() => guarded.ping(undefined as never, { experimental_caller: { kind: "plugin", pluginId: "elsewhere" } } as never)).toThrow(/pins\.\*/);
  });

  it("guards state_set through the registered handler", async () => {
    const { fake } = await start();
    const set = fake.rpc.get("state_set");
    expect(() => set?.({ key: "thr_a:x|item:m#iris#0", state: {} }, { experimental_caller: { kind: "plugin", pluginId: "elsewhere" } })).toThrow();
    expect(await set?.({ key: "pins:thr_a", state: { pins: [] } }, { experimental_caller: { kind: "client" } })).toEqual({ ok: false });
  });
});
