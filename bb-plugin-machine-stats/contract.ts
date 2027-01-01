import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const cpuStatsSchema = z.object({
  percent: z.number().min(0).max(100),
  cores: z.number().int().min(1),
  tempC: z.number().finite().nullable(),
  load1m: z.number().finite().nullable(),
  load5m: z.number().finite().nullable(),
  load15m: z.number().finite().nullable(),
});

export const memoryStatsSchema = z.object({
  usedBytes: z.number().nonnegative(),
  totalBytes: z.number().positive(),
  percent: z.number().min(0).max(100),
  unified: z.boolean(),
  swapUsedBytes: z.number().nonnegative(),
  swapTotalBytes: z.number().nonnegative(),
});

export const diskStatsSchema = z.object({
  usedBytes: z.number().nonnegative(),
  totalBytes: z.number().positive(),
  percent: z.number().min(0).max(100),
  path: z.string(),
});

export const gpuStatsSchema = z.object({
  name: z.string().nullable(),
  percent: z.number().min(0).max(100).nullable(),
  tempC: z.number().finite().nullable(),
  vramUsedBytes: z.number().nonnegative().nullable(),
  vramTotalBytes: z.number().positive().nullable(),
  vramPercent: z.number().min(0).max(100).nullable(),
  powerWatts: z.number().nonnegative().nullable(),
  state: z.enum(["active", "sleeping"]),
});

export const batteryStatsSchema = z.object({
  percent: z.number().min(0).max(100),
  charging: z.boolean(),
  pluggedIn: z.boolean(),
});

export const powerStatsSchema = z.object({
  systemWatts: z.number().nonnegative().nullable(),
  chipWatts: z.number().nonnegative().nullable(),
});

export const machineStatsSchema = z.object({
  collectedAtMs: z.number().finite(),
  platform: z.enum(["linux", "darwin", "win32", "other"]),
  cpu: cpuStatsSchema,
  memory: memoryStatsSchema,
  disk: diskStatsSchema.nullable(),
  gpu: gpuStatsSchema.nullable(),
  battery: batteryStatsSchema.nullable(),
  power: powerStatsSchema.nullable(),
});

export type MachineStats = z.infer<typeof machineStatsSchema>;
export type GpuStats = z.infer<typeof gpuStatsSchema>;
export type BatteryStats = z.infer<typeof batteryStatsSchema>;
export type PowerStats = z.infer<typeof powerStatsSchema>;

export const hostStatsResultSchema = z.object({
  hostId: z.string(),
  hostName: z.string().nullable(),
  status: z.enum(["ok", "offline", "unavailable", "error"]),
  stats: machineStatsSchema.nullable(),
  message: z.string().nullable(),
  fetchedAtMs: z.number().finite(),
});

export type HostStatsResult = z.infer<typeof hostStatsResultSchema>;

export const hostContract = defineRpcContract({
  sample: {
    input: z
      .object({
        diskPath: z.string().nullable().optional(),
      })
      .strict(),
    output: machineStatsSchema,
    experimental_retryable: true,
  },
});

export const rpcContract = defineRpcContract({
  getHostStats: {
    input: z
      .object({
        hostId: z.string().min(1),
        diskPath: z.string().nullable().optional(),
        refresh: z.boolean().optional(),
      })
      .strict(),
    output: hostStatsResultSchema,
  },
});

export interface MachineStatsSettings {
  refreshIntervalSeconds: number;
  showTemps: boolean;
  showBattery: boolean;
  showPower: boolean;
  showSwap: boolean;
  showLoad: boolean;
}

export const DEFAULT_SETTINGS: MachineStatsSettings = {
  refreshIntervalSeconds: 3,
  showTemps: true,
  showBattery: false,
  showPower: false,
  showSwap: false,
  showLoad: false,
};
