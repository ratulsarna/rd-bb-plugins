import { describe, expect, it } from "vitest";
import { createBbSource, flag, outputBytes } from "../bb-source";
import type { ProjectSource } from "../project-source";
import { deferred, fakeBb } from "./server-fake";

function setup() {
  const fake = fakeBb();
  fake.threads.set("thr_a", { id: "thr_a", projectId: "prj_1", environment: { id: "env_1", path: "/ws", hostId: "h" } });
  fake.threads.set("thr_b", { id: "thr_b", projectId: "prj_1" });
  const pr = { branchCalls: [] as unknown[] };
  const project = {
    pullRequest: async (_threadId: string, opts?: { branch?: boolean }) => {
      pr.branchCalls.push(opts?.branch);
      return { ok: true, environmentId: "env_1", branch: null, pullRequest: null, unavailable: null };
    },
  } as unknown as ProjectSource;
  return { fake, source: createBbSource(fake.bb, project), pr };
}

const count = (calls: { method: string }[], method: string) => calls.filter((c) => c.method === method).length;

describe("query switches", () => {
  it("reads 0, false, no and off as off", () => {
    for (const v of ["0", "false", "no", "off", " 0 "]) expect(flag(v)).toBe(false);
    for (const v of ["1", "true", "", "yes"]) expect(flag(v)).toBe(true);
    expect(flag(undefined)).toBe(false);
    expect(outputBytes("0")).toBe(0);
    expect(outputBytes("1")).toBe(4096);
    expect(outputBytes("100000")).toBe(16_384);
    expect(outputBytes("10")).toBe(256);
  });
});

describe("bb data cache", () => {
  it("shares bb-wide sources across threads", async () => {
    const { fake, source } = setup();
    fake.override("system.usageLimits", async () => ({ anthropic: { status: "ok", windows: [{ label: "5h", usedPercent: 40 }] } }));
    await source.read("thr_a", "bb:usage");
    await source.read("thr_b", "bb:usage");
    await source.read(null, "bb:usage");
    expect(count(fake.calls, "system.usageLimits")).toBe(1);
  });

  it("keeps thread sources per thread", async () => {
    const { fake, source } = setup();
    await source.read("thr_a", "bb:thread");
    await source.read("thr_b", "bb:thread");
    await source.read("thr_a", "bb:thread");
    expect(count(fake.calls, "threads.get")).toBe(2);
  });

  it("asks again after an error instead of serving it for the cache's lifetime", async () => {
    const { fake, source } = setup();
    let fail = true;
    fake.override("hosts.list", async () => {
      if (fail) throw new Error("bb is restarting");
      return [{ name: "mac", status: "online" }];
    });
    expect(await source.read(null, "bb:machines")).toMatchObject({ ok: false });
    fail = false;
    expect(await source.read(null, "bb:machines")).toMatchObject({ ok: true, value: [{ name: "mac" }] });
  });

  it("stores nothing for a spec that doesn't parse", async () => {
    const { fake, source } = setup();
    const r = await source.read("thr_a", "bb:nonsense");
    expect(r.ok).toBe(false);
    expect(fake.calls).toEqual([]);
  });

  it("reads no usage for ?usage=0 and no output for ?output=0", async () => {
    const { fake, source } = setup();
    fake.override("threads.list", async () => [{ id: "thr_b", projectId: "prj_1", deletedAt: null }]);
    fake.override("threads.context", async () => ({ usage: { usedTokens: 1, modelContextWindow: 10 } }));
    await source.read("thr_a", "bb:threads?usage=0");
    expect(count(fake.calls, "threads.context")).toBe(0);
    await source.read("thr_a", "bb:threads?usage=1");
    expect(count(fake.calls, "threads.context")).toBe(1);
    fake.override("terminals.list", async () => ({ sessions: [{ id: "t1", title: "dev" }] }));
    await source.read("thr_a", "bb:terminals?output=0");
    expect(count(fake.calls, "terminals.output")).toBe(0);
  });

  it("lists the thread's and its environment's terminals at once", async () => {
    const { fake, source } = setup();
    const gate = deferred<{ sessions: unknown[] }>();
    let started = 0;
    fake.override("terminals.list", async () => {
      started++;
      return gate.promise;
    });
    const read = source.read("thr_a", "bb:terminals");
    await new Promise((r) => setTimeout(r, 10));
    expect(started).toBe(2);
    gate.resolve({ sessions: [{ id: "t1", title: "dev", status: "running" }] });
    expect(await read).toMatchObject({ ok: true, value: [{ id: "t1" }] });
  });

  it("reads a pull request without reading the checkout for its branch", async () => {
    const { source, pr } = setup();
    expect(await source.read("thr_a", "bb:pr")).toEqual({ ok: true, value: null });
    expect(pr.branchCalls).toEqual([false]);
  });
});
