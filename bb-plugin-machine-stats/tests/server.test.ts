import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  createFakePluginHost,
  experimental_scanPublicSdkOnly,
  makeHostResponse,
} from "@get-bb/plugin-sdk/testing";
import type { HostStatsResult, MachineStats } from "../contract";
import plugin from "../server";

const SAMPLE_STATS: MachineStats = {
  collectedAtMs: 1_700_000_000_000,
  platform: "linux",
  cpu: {
    percent: 24.5,
    cores: 16,
    tempC: 54,
    load1m: 1.2,
    load5m: 0.9,
    load15m: 0.7,
  },
  memory: {
    usedBytes: 8 * 1024 ** 3,
    totalBytes: 32 * 1024 ** 3,
    percent: 25,
    unified: false,
    swapUsedBytes: 0,
    swapTotalBytes: 8 * 1024 ** 3,
  },
  disk: {
    usedBytes: 171 * 1024 ** 3,
    totalBytes: 668 * 1024 ** 3,
    percent: 25.6,
    path: "/home/ratul/project",
  },
  gpu: {
    name: "NVIDIA GeForce RTX 4080 Laptop GPU",
    percent: 12,
    tempC: 46,
    vramUsedBytes: 2 * 1024 ** 3,
    vramTotalBytes: 12 * 1024 ** 3,
    vramPercent: 16.7,
    powerWatts: 22.5,
    state: "active",
  },
  battery: { percent: 85, charging: false, pluggedIn: true },
  power: { systemWatts: null, chipWatts: 22.5 },
};

describe("machine-stats server", () => {
  it("caches per-host samples and bypasses cache on refresh", async () => {
    const hostCall = vi.fn(async () => SAMPLE_STATS);
    const { bb, harness } = createFakePluginHost({
      pluginId: "machine-stats",
      sdk: {
        hosts: {
          get: async ({ hostId }) =>
            makeHostResponse({
              id: hostId,
              name: "omarchy",
              status: "connected",
            }),
        },
      },
      experimental_callHostRpc: hostCall,
    });
    await plugin(bb);

    try {
      const first = (await harness.behavior.callRpc("getHostStats", {
        hostId: "host_1",
        diskPath: "/home/ratul/project",
      })) as HostStatsResult;
      const second = (await harness.behavior.callRpc("getHostStats", {
        hostId: "host_1",
        diskPath: "/home/ratul/project",
      })) as HostStatsResult;
      expect(first.status).toBe("ok");
      expect(second.status).toBe("ok");
      expect(hostCall).toHaveBeenCalledTimes(1);

      await harness.behavior.callRpc("getHostStats", {
        hostId: "host_1",
        diskPath: "/home/ratul/project",
        refresh: true,
      });
      expect(hostCall).toHaveBeenCalledTimes(2);
    } finally {
      await harness.lifecycle.dispose();
    }
  });

  it("does not invoke host RPC for disconnected or paused machines", async () => {
    const hostCall = vi.fn(async () => SAMPLE_STATS);
    const { bb, harness } = createFakePluginHost({
      pluginId: "machine-stats",
      sdk: {
        hosts: {
          get: async ({ hostId }) =>
            makeHostResponse({
              id: hostId,
              name: "rdlegion",
              status: "disconnected",
            }),
        },
      },
      experimental_callHostRpc: hostCall,
    });
    await plugin(bb);

    try {
      const result = (await harness.behavior.callRpc("getHostStats", {
        hostId: "host_offline",
      })) as HostStatsResult;
      expect(result.status).toBe("offline");
      expect(result.stats).toBeNull();
      expect(hostCall).not.toHaveBeenCalled();
    } finally {
      await harness.lifecycle.dispose();
    }
  });

  it("serves CLI list and show commands", async () => {
    const { bb, harness } = createFakePluginHost({
      pluginId: "machine-stats",
      sdk: {
        hosts: {
          list: async () => [
            makeHostResponse({
              id: "host_1",
              name: "omarchy",
              status: "connected",
            }),
          ],
          get: async ({ hostId }) =>
            makeHostResponse({
              id: hostId,
              name: "omarchy",
              status: "connected",
            }),
        },
      },
      experimental_callHostRpc: async () => SAMPLE_STATS,
    });
    await plugin(bb);

    try {
      const shown = await harness.behavior.runCli(["show", "omarchy"]);
      expect(shown.exitCode).toBe(0);
      expect(shown.stdout).toContain("omarchy");
      expect(shown.stdout).toContain("CPU:");
      expect(shown.stdout).toContain("VRAM:");

      const jsonRes = await harness.behavior.runCli(["list", "--json"]);
      expect(jsonRes.exitCode).toBe(0);
      const parsed = JSON.parse(jsonRes.stdout);
      expect(parsed).toHaveLength(1);
      expect(parsed[0].hostId).toBe("host_1");
    } finally {
      await harness.lifecycle.dispose();
    }
  });

  it("imports only public SDK entrypoints", async () => {
    const packageRoot = resolve(__dirname, "..");
    const report = await experimental_scanPublicSdkOnly(packageRoot, {
      allow: [
        /^react$/,
        /^clsx$/,
        /^tailwind-merge$/,
        /^@testing-library\/react$/,
        /^vitest\/config$/,
        /^@\//,
      ],
    });
    expect(report.violations).toEqual([]);
    expect(report.privateDependencies).toEqual([]);
  });
});
