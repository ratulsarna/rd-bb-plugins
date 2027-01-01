import { describe, expect, it } from "vitest";
import { experimental_createHostEntryHarness } from "@get-bb/plugin-sdk/testing/host";
import hostEntry from "../host";
import {
  computeCpuPercent,
  parseDarwinVmStat,
  parseIoregGpu,
  parseLinuxMeminfo,
  parseMacmonSample,
  parseNvidiaSmiOutput,
  parsePmsetBattery,
  pickLinuxCpuTempC,
} from "../lib/collectors";

describe("collectors parsers", () => {
  it("computes CPU utilization from tick deltas", () => {
    const prev = [
      { user: 100, nice: 0, sys: 50, idle: 850, irq: 0 },
      { user: 200, nice: 0, sys: 50, idle: 750, irq: 0 },
    ];
    const curr = [
      { user: 150, nice: 0, sys: 75, idle: 925, irq: 0 }, // 75 active / 150 total
      { user: 225, nice: 0, sys: 75, idle: 850, irq: 0 }, // 50 active / 150 total
    ];
    // 125 / 300 = 41.666... -> 41.7%
    expect(computeCpuPercent(prev, curr)).toBe(41.7);
  });

  it("parses Linux /proc/meminfo accurately", () => {
    const sample = [
      "MemTotal:       32237416 kB",
      "MemFree:         2000000 kB",
      "MemAvailable:   25246640 kB",
      "SwapTotal:       8388604 kB",
      "SwapFree:        7318696 kB",
    ].join("\n");
    const mem = parseLinuxMeminfo(sample);
    expect(mem).not.toBeNull();
    expect(mem!.totalBytes).toBe(32237416 * 1024);
    expect(mem!.usedBytes).toBe((32237416 - 25246640) * 1024);
    expect(mem!.swapTotalBytes).toBe(8388604 * 1024);
    expect(mem!.swapUsedBytes).toBe((8388604 - 7318696) * 1024);
    expect(mem!.percent).toBeCloseTo(21.7, 1);
  });

  it("parses NVIDIA DGX Spark GB10 (unified memory with [N/A] VRAM)", () => {
    const out = "NVIDIA GB10, 0 %, [N/A], [N/A], 63, 6.01 W\n";
    const parsed = parseNvidiaSmiOutput(out);
    expect(parsed).not.toBeNull();
    expect(parsed!.unifiedMemory).toBe(true);
    expect(parsed!.gpu).toEqual({
      name: "NVIDIA GB10",
      percent: 0,
      tempC: 63,
      vramUsedBytes: null,
      vramTotalBytes: null,
      vramPercent: null,
      powerWatts: 6,
      state: "active",
    });
  });

  it("parses discrete RTX 4080 Laptop GPU with VRAM", () => {
    const out =
      "NVIDIA GeForce RTX 4080 Laptop GPU, 42 %, 1831 MiB, 12282 MiB, 44.34, 48.2 W\n";
    const parsed = parseNvidiaSmiOutput(out);
    expect(parsed).not.toBeNull();
    expect(parsed!.unifiedMemory).toBe(false);
    expect(parsed!.gpu.name).toBe("NVIDIA GeForce RTX 4080 Laptop GPU");
    expect(parsed!.gpu.percent).toBe(42);
    expect(parsed!.gpu.tempC).toBe(44.3);
    expect(parsed!.gpu.vramUsedBytes).toBe(1831 * 1024 * 1024);
    expect(parsed!.gpu.vramTotalBytes).toBe(12282 * 1024 * 1024);
    expect(parsed!.gpu.vramPercent).toBeCloseTo(14.9, 1);
    expect(parsed!.gpu.powerWatts).toBe(48.2);
  });

  it("parses Apple Silicon macmon JSON payload", () => {
    const line = JSON.stringify({
      cpu_active_ratio: 0.04108,
      gpu_active_ratio: 0.055074,
      gpu_power: 0.26,
      chip_power: 1.81,
      sys_power: 20.31,
      battery_percent: 80,
      battery_charging: false,
      battery_plugged: true,
      memory: {
        ram_total: 51539607552,
        ram_usage: 29746315264,
        swap_total: 0,
        swap_usage: 0,
      },
      temp: {
        cpu_temp_avg: 44.47,
        gpu_temp_avg: 42.26,
      },
    });
    const parsed = parseMacmonSample(line);
    expect(parsed).not.toBeNull();
    expect(parsed!.cpuPercent).toBe(4.1);
    expect(parsed!.cpuTempC).toBe(44.5);
    expect(parsed!.gpu?.percent).toBe(5.5);
    expect(parsed!.gpu?.tempC).toBe(42.3);
    expect(parsed!.memory?.totalBytes).toBe(51539607552);
    expect(parsed!.battery).toEqual({
      percent: 80,
      charging: false,
      pluggedIn: true,
    });
    expect(parsed!.power).toEqual({ systemWatts: 20.3, chipWatts: 1.8 });
  });

  it("parses macOS vm_stat, ioreg, and pmset fallbacks", () => {
    const vmStat = [
      "Mach Virtual Memory Statistics: (page size of 16384 bytes)",
      "Pages wired down: 237632.",
      "Pages purgeable: 91760.",
      "Anonymous pages: 1472540.",
      "Pages occupied by compressor: 150000.",
    ].join("\n");
    const mem = parseDarwinVmStat(
      vmStat,
      51539607552,
      "total = 2048.00M  used = 512.00M  free = 1536.00M  (encrypted)",
    );
    expect(mem).not.toBeNull();
    expect(mem!.swapTotalBytes).toBe(2048 * 1024 * 1024);
    expect(mem!.swapUsedBytes).toBe(512 * 1024 * 1024);
    expect(mem!.percent).toBeGreaterThan(40);
    expect(mem!.percent).toBeLessThan(70);

    const ioreg =
      '"PerformanceStatistics" = {"Device Utilization %"=18}\n"model" = "Apple M3 Max"';
    expect(parseIoregGpu(ioreg)).toMatchObject({
      name: "Apple M3 Max",
      percent: 18,
      state: "active",
    });

    const pmset =
      "Now drawing from 'AC Power'\n -InternalBattery-0\t80%; AC attached; not charging present: true";
    expect(parsePmsetBattery(pmset)).toEqual({
      percent: 80,
      charging: false,
      pluggedIn: true,
    });
  });

  it("prefers coretemp Package id 0 over individual cores and falls back to acpitz", () => {
    expect(
      pickLinuxCpuTempC([
        { hwmonName: "acpitz", label: "temp1", tempC: 52 },
        { hwmonName: "coretemp", label: "Core 0", tempC: 48 },
        { hwmonName: "coretemp", label: "Package id 0", tempC: 55.2 },
      ]),
    ).toBe(55.2);

    expect(
      pickLinuxCpuTempC([
        { hwmonName: "acpitz", label: "temp1", tempC: 70 },
        { hwmonName: "acpitz", label: "temp2", tempC: 80 },
      ]),
    ).toBe(75);
  });
});

describe("host entry harness", () => {
  it("samples live stats from the local machine and satisfies the contract", async () => {
    const harness = experimental_createHostEntryHarness(hostEntry);
    try {
      const sample = await harness.experimental_call("sample", {
        diskPath: process.cwd(),
      });
      expect(sample.cpu.cores).toBeGreaterThanOrEqual(1);
      expect(sample.cpu.percent).toBeGreaterThanOrEqual(0);
      expect(sample.cpu.percent).toBeLessThanOrEqual(100);
      expect(sample.memory.totalBytes).toBeGreaterThan(0);
      expect(sample.disk).not.toBeNull();
      expect(sample.disk!.totalBytes).toBeGreaterThan(0);
    } finally {
      await harness.experimental_dispose();
    }
  });
});
