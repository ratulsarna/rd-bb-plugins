import {
  experimental_BbHttpError,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  DEFAULT_SETTINGS,
  hostContract,
  rpcContract,
  type HostStatsResult,
  type MachineStats,
} from "./contract";
import {
  formatBattery,
  formatBytesPair,
  formatLoad,
  formatPercent,
  formatTemp,
  formatWatts,
} from "./lib/format";

export { rpcContract };

interface CacheEntry {
  result: HostStatsResult;
  expiresAtMs: number;
}

const MAX_CACHE_ENTRIES = 128;

function hostLifecycleLabel(phase: string): string {
  switch (phase) {
    case "suspended":
      return "Paused";
    case "suspending":
      return "Pausing";
    case "resuming":
      return "Resuming";
    case "creating":
      return "Starting";
    case "removing":
      return "Removing";
    case "destroyed":
      return "Removed";
    default:
      return "Offline";
  }
}

function formatStatsForCli(
  name: string,
  result: HostStatsResult,
): string {
  if (result.status !== "ok" || !result.stats) {
    return `${name}: ${result.message ?? result.status}`;
  }
  const s: MachineStats = result.stats;
  const lines = [
    `${name} (${s.platform}, ${s.cpu.cores} cores)`,
    `  CPU:    ${formatPercent(s.cpu.percent)}${s.cpu.tempC !== null ? ` (${formatTemp(s.cpu.tempC)})` : ""}`,
    `  Memory: ${formatBytesPair(s.memory.usedBytes, s.memory.totalBytes)} (${formatPercent(s.memory.percent)})${s.memory.unified ? " unified" : ""}`,
  ];
  if (s.disk) {
    lines.push(
      `  Disk:   ${formatBytesPair(s.disk.usedBytes, s.disk.totalBytes)} (${formatPercent(s.disk.percent)}) [${s.disk.path}]`,
    );
  }
  if (s.gpu) {
    if (s.gpu.state === "sleeping") {
      lines.push("  GPU:    Sleeping");
    } else {
      const gpuPct =
        s.gpu.percent !== null ? formatPercent(s.gpu.percent) : "n/a";
      const gpuTemp =
        s.gpu.tempC !== null ? ` (${formatTemp(s.gpu.tempC)})` : "";
      const gpuName = s.gpu.name ? ` [${s.gpu.name}]` : "";
      lines.push(`  GPU:    ${gpuPct}${gpuTemp}${gpuName}`);
      if (s.gpu.vramUsedBytes !== null && s.gpu.vramTotalBytes !== null) {
        lines.push(
          `  VRAM:   ${formatBytesPair(s.gpu.vramUsedBytes, s.gpu.vramTotalBytes)} (${formatPercent(s.gpu.vramPercent ?? 0)})`,
        );
      }
    }
  }
  if (s.memory.swapTotalBytes > 0) {
    lines.push(
      `  Swap:   ${formatBytesPair(s.memory.swapUsedBytes, s.memory.swapTotalBytes)}`,
    );
  }
  if (s.battery) {
    lines.push(`  Battery: ${formatBattery(s.battery)}`);
  }
  if (s.power) {
    const parts: string[] = [];
    if (s.power.systemWatts !== null)
      parts.push(`sys ${formatWatts(s.power.systemWatts)}`);
    if (s.power.chipWatts !== null)
      parts.push(`chip/gpu ${formatWatts(s.power.chipWatts)}`);
    if (parts.length > 0) lines.push(`  Power:  ${parts.join(", ")}`);
  }
  const load = formatLoad(s.cpu);
  if (load) lines.push(`  Load:   ${load}`);
  return lines.join("\n");
}

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    refreshIntervalSeconds: {
      type: "number",
      label: "Refresh interval (seconds)",
      experimental_schema: z.number().int().min(1).max(60),
      default: DEFAULT_SETTINGS.refreshIntervalSeconds,
    },
    showTemps: {
      type: "boolean",
      label: "Show temperatures",
      default: DEFAULT_SETTINGS.showTemps,
    },
    showBattery: {
      type: "boolean",
      label: "Show battery",
      default: DEFAULT_SETTINGS.showBattery,
    },
    showPower: {
      type: "boolean",
      label: "Show power draw (W)",
      default: DEFAULT_SETTINGS.showPower,
    },
    showSwap: {
      type: "boolean",
      label: "Show swap memory",
      default: DEFAULT_SETTINGS.showSwap,
    },
    showLoad: {
      type: "boolean",
      label: "Show load average",
      default: DEFAULT_SETTINGS.showLoad,
    },
  });

  let refreshIntervalSeconds = (await settings.get()).refreshIntervalSeconds;
  settings.onChange((next) => {
    refreshIntervalSeconds = next.refreshIntervalSeconds;
  });

  const hostClient = bb.hosts.experimental_client({ contract: hostContract });
  const cache = new Map<string, CacheEntry>();
  const inflight = new Map<string, Promise<HostStatsResult>>();

  function cacheTtlMs(): number {
    return Math.max(1000, Math.min(2500, refreshIntervalSeconds * 1000 - 500));
  }

  function setCached(key: string, result: HostStatsResult, ttlMs: number) {
    if (cache.size >= MAX_CACHE_ENTRIES && !cache.has(key)) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    cache.set(key, { result, expiresAtMs: Date.now() + ttlMs });
  }

  function dropHostCache(hostId: string) {
    const prefix = `${hostId}::`;
    for (const key of cache.keys()) {
      if (key.startsWith(prefix)) cache.delete(key);
    }
  }

  bb.events.on("experimental_host.deleted", ({ host }) => {
    dropHostCache(host.id);
  });

  async function sampleHost(
    hostId: string,
    diskPath: string | null | undefined,
    options: { refresh?: boolean; signal?: AbortSignal } = {},
  ): Promise<HostStatsResult> {
    const normalizedPath = diskPath?.trim() || null;
    const key = `${hostId}::${normalizedPath ?? ""}`;
    const now = Date.now();

    if (!options.refresh) {
      const cached = cache.get(key);
      if (cached && cached.expiresAtMs > now) {
        return cached.result;
      }
      const pending = inflight.get(key);
      if (pending) {
        return pending;
      }
    }

    const run = (async (): Promise<HostStatsResult> => {
      let hostName: string | null = null;
      try {
        const host = await bb.sdk.hosts.get({ hostId });
        hostName = host.name;
        if (host.status !== "connected" || host.lifecycle.phase !== "active") {
          const result: HostStatsResult = {
            hostId,
            hostName,
            status: "offline",
            stats: null,
            message: hostLifecycleLabel(host.lifecycle.phase),
            fetchedAtMs: Date.now(),
          };
          setCached(key, result, 2000);
          return result;
        }
      } catch (error) {
        if (
          error instanceof experimental_BbHttpError &&
          error.status === 404
        ) {
          return {
            hostId,
            hostName: null,
            status: "unavailable",
            stats: null,
            message: "Machine removed",
            fetchedAtMs: Date.now(),
          };
        }
        return {
          hostId,
          hostName,
          status: "error",
          stats: null,
          message: "Could not check machine status",
          fetchedAtMs: Date.now(),
        };
      }

      try {
        const stats = await hostClient.call(
          "sample",
          { diskPath: normalizedPath },
          { hostId, signal: options.signal },
        );
        const result: HostStatsResult = {
          hostId,
          hostName,
          status: "ok",
          stats,
          message: null,
          fetchedAtMs: Date.now(),
        };
        setCached(key, result, cacheTtlMs());
        return result;
      } catch (error) {
        bb.log.warn(
          `Failed to sample stats for ${hostId}: ${error instanceof Error ? error.message : String(error)}`,
        );
        const result: HostStatsResult = {
          hostId,
          hostName,
          status: "error",
          stats: null,
          message: "Could not read machine stats",
          fetchedAtMs: Date.now(),
        };
        setCached(key, result, 1500);
        return result;
      }
    })();

    inflight.set(key, run);
    try {
      return await run;
    } finally {
      if (inflight.get(key) === run) {
        inflight.delete(key);
      }
    }
  }

  bb.rpc.register(rpcContract, {
    getHostStats: async ({ hostId, diskPath, refresh }, ctx) =>
      sampleHost(hostId, diskPath, {
        refresh,
        signal: ctx.experimental_signal,
      }),
  });

  const usage = [
    "Usage:",
    "  bb machine-stats list [--json]",
    "  bb machine-stats show [host-id-or-name] [--disk <path>] [--json]",
  ].join("\n");

  bb.cli.register({
    name: "machine-stats",
    summary: "Inspect live CPU, memory, disk, GPU, and temperature stats on BB machines",
    commands: [
      {
        name: "list",
        summary: "Show live stats for all connected machines",
        usage: "bb machine-stats list [--json]",
      },
      {
        name: "show",
        summary: "Show live stats for one machine (by id or name)",
        usage: "bb machine-stats show [host-id-or-name] [--disk <path>] [--json]",
      },
    ],
    async run(argv) {
      const json = argv.includes("--json");
      let diskPath: string | null = null;
      const positional: string[] = [];
      for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]!;
        if (arg === "--json") continue;
        if (arg === "--disk" && i + 1 < argv.length) {
          diskPath = argv[++i]!;
          continue;
        }
        positional.push(arg);
      }

      const [command, target] = positional;
      if (command === "help" || command === "--help") {
        return { exitCode: 0, stdout: usage };
      }

      const roster = await bb.sdk.hosts.list();
      const activeHosts = roster.filter(
        (h) => h.lifecycle.phase !== "destroyed",
      );

      if (command === undefined || command === "list") {
        const results = await Promise.all(
          activeHosts.map(async (host) => ({
            host,
            result: await sampleHost(host.id, diskPath, { refresh: true }),
          })),
        );
        if (json) {
          return {
            exitCode: 0,
            stdout: JSON.stringify(results.map((r) => r.result)),
          };
        }
        if (results.length === 0) {
          return { exitCode: 0, stdout: "No machines enrolled." };
        }
        return {
          exitCode: 0,
          stdout: results
            .map(({ host, result }) => formatStatsForCli(host.name, result))
            .join("\n\n"),
        };
      }

      if (command === "show") {
        const query = target?.toLowerCase();
        const host = query
          ? activeHosts.find(
              (h) =>
                h.id.toLowerCase() === query ||
                h.name.toLowerCase() === query ||
                h.name.toLowerCase().includes(query),
            )
          : activeHosts.find((h) => h.status === "connected") ?? activeHosts[0];

        if (!host) {
          return {
            exitCode: 1,
            stderr: target
              ? `No machine matching "${target}".`
              : "No machines enrolled.",
          };
        }
        const result = await sampleHost(host.id, diskPath, { refresh: true });
        return {
          exitCode: 0,
          stdout: json
            ? JSON.stringify(result)
            : formatStatsForCli(host.name, result),
        };
      }

      return { exitCode: 1, stderr: usage };
    },
  });

  bb.onDispose(() => {
    cache.clear();
    inflight.clear();
  });
}
