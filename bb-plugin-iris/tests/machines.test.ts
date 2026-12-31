import { describe, expect, it } from "vitest";
import { createBbSource } from "../bb-source";
import { mergeMachines, normalizeMachines, readAmount, readSize, sortMachines, strainOf } from "../core/machines";
import type { ProjectSource } from "../project-source";
import { fakeBb } from "./server-fake";

describe("figures", () => {
  it("reads sizes and shares in the forms tools print", () => {
    expect(readSize("1.2 GB")).toBe(1.2e9);
    expect(readSize("2GiB")).toBe(2 * 1024 ** 3);
    expect(readSize("1,024 kb")).toBe(1_024_000);
    expect(readSize("lots")).toBeNull();
    expect(readAmount(62)).toEqual({ percent: 62, text: "62%" });
    expect(readAmount("62%")).toEqual({ percent: 62, text: "62%" });
    expect(readAmount("12/32 GB")).toEqual({ percent: 37.5, text: "12 GB of 32 GB" });
    expect(readAmount({ free: "8 GB", total: "32 GB" })?.percent).toBe(75);
    expect(readAmount("9 GB")).toEqual({ percent: null, text: "9 GB" });
    expect(readAmount("n/a")).toBeNull();
  });
  it("keeps what is missing missing, and a true zero a zero", () => {
    const [a, b] = normalizeMachines([{ name: "a" }, { name: "b", cpu: 0, threads: 0 }]).machines;
    expect(a).toMatchObject({ threads: null, threadLimit: null, load: null, memory: null, disk: null, lastSeen: null, presence: "unknown" });
    expect(b).toMatchObject({ threads: 0, load: { percent: 0, text: "0%" } });
  });
  it("reads a load average against the cores", () => {
    expect(normalizeMachines([{ name: "a", load: [4, 3, 2], cores: 8 }]).machines[0].load).toEqual({ percent: 50, text: "4.0 on 8 cores" });
    expect(normalizeMachines([{ name: "a", load: 4 }]).machines[0].load).toEqual({ percent: null, text: "4.0 load" });
  });
  it("warns only when nearly full", () => {
    expect(strainOf("disk", { percent: 92, text: "" })).toBe("warn");
    expect(strainOf("disk", { percent: 98, text: "" })).toBe("bad");
    expect(strainOf("load", { percent: 100, text: "" })).toBe("warn");
    expect(strainOf("memory", null)).toBe("ok");
  });
});

describe("merging a card's figures into bb's machines", () => {
  const live = normalizeMachines([{ id: "h1", name: "Studio", status: "connected", threads: 2 }, { id: "h2", name: "Build", status: "disconnected", lastSeenAt: 1_796_000_000_000 }]).machines;
  it("matches by id, then name, and lets bb decide who is connected", () => {
    const extra = normalizeMachines([{ name: "studio", status: "offline", cpu: 20, threads: 9, threadLimit: 4 }, { id: "h2", name: "other", disk: 50 }]).machines;
    const { machines, unmatched } = mergeMachines(live, extra);
    expect(unmatched).toEqual([]);
    expect(machines[0]).toMatchObject({ name: "Studio", presence: "connected", threads: 2, threadLimit: 4, load: { percent: 20 } });
    expect(machines[1]).toMatchObject({ name: "Build", presence: "offline", disk: { percent: 50 } });
  });
  it("adds a machine bb doesn't know only when it says its status, else names it", () => {
    const extra = normalizeMachines([{ name: "Printer", status: "online" }, { name: "Typo", cpu: 5 }]).machines;
    const { machines, unmatched } = mergeMachines(live, extra);
    expect(machines.map((m) => m.name)).toEqual(["Studio", "Build", "Printer"]);
    expect(unmatched).toEqual(["Typo"]);
    expect(sortMachines(machines).map((m) => m.name)).toEqual(["Printer", "Studio", "Build"]);
  });
  it("says what it can't read", () => {
    expect(normalizeMachines([{ cpu: 3 }]).problems).toEqual(["machine 1 needs a name or an id"]);
    expect(normalizeMachines(4).problems[0]).toMatch(/needs a list/);
    expect(normalizeMachines({ box: { cpu: 3 } }).machines[0].name).toBe("box");
    expect(normalizeMachines(Array.from({ length: 1000 }, (_, k) => ({ name: `m${k}` }))).problems[0]).toBe("showing the first 500 of 1000 machines");
  });
});

describe("bb:machines", () => {
  const read = async (running: () => unknown) => {
    const fake = fakeBb();
    fake.override("hosts.list", async () => [{ id: "h1", name: "Studio", status: "connected", kind: "desktop", lastSeenAt: 5 }, { id: "h2", name: "Build", status: "disconnected", kind: null, lastSeenAt: null }]);
    fake.override("threads.listRunning", async () => running());
    const r = await createBbSource(fake.bb, {} as ProjectSource).read(null, "bb:machines");
    return { rows: (r as { value: Record<string, unknown>[] }).value, fake };
  };
  it("counts the running threads of each machine in one call", async () => {
    const { rows, fake } = await read(() => [{ id: "t1", hostId: "h1" }, { id: "t2", hostId: "h1" }, { id: "t3", hostId: null }]);
    expect(rows).toEqual([
      { id: "h1", name: "Studio", status: "connected", lastSeenAt: 5, kind: "desktop", threads: 2 },
      { id: "h2", name: "Build", status: "disconnected", lastSeenAt: null, kind: null, threads: 0 },
    ]);
    expect(fake.calls.filter((c) => c.method === "threads.listRunning")).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain("t1");
  });
  it("leaves the count unknown when bb can't say", async () => {
    const { rows } = await read(() => {
      throw new Error("no");
    });
    expect(rows.map((r) => r.threads)).toEqual([null, null]);
  });
});
