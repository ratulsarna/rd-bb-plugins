import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, readdir, readFile, statfs } from "node:fs/promises";
import os from "node:os";
import { delimiter, join } from "node:path";
import type {
  BatteryStats,
  GpuStats,
  MachineStats,
  PowerStats,
} from "../contract";

export interface CpuTimes {
  user: number;
  nice: number;
  sys: number;
  idle: number;
  irq: number;
}

export interface HwmonSensor {
  hwmonName: string;
  label: string;
  tempC: number;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function computeCpuPercent(
  prev: readonly CpuTimes[],
  curr: readonly CpuTimes[],
): number {
  const count = Math.min(prev.length, curr.length);
  if (count === 0) return 0;

  let idleDelta = 0;
  let totalDelta = 0;

  for (let i = 0; i < count; i++) {
    const a = prev[i]!;
    const b = curr[i]!;
    const prevTotal = a.user + a.nice + a.sys + a.idle + a.irq;
    const currTotal = b.user + b.nice + b.sys + b.idle + b.irq;
    const dt = currTotal - prevTotal;
    const di = b.idle - a.idle;
    if (dt > 0) {
      totalDelta += dt;
      idleDelta += Math.max(0, di);
    }
  }

  if (totalDelta <= 0) return 0;
  return clampPercent(((totalDelta - idleDelta) / totalDelta) * 100);
}

export function parseLinuxMeminfo(text: string): {
  usedBytes: number;
  totalBytes: number;
  percent: number;
  swapUsedBytes: number;
  swapTotalBytes: number;
} | null {
  const fields = new Map<string, number>();
  for (const line of text.split("\n")) {
    const match = /^([A-Za-z0-9_()]+):\s+(\d+)\s*kB/i.exec(line.trim());
    if (match) {
      fields.set(match[1]!, Number(match[2]!) * 1024);
    }
  }

  const totalBytes = fields.get("MemTotal");
  if (!totalBytes || totalBytes <= 0) return null;

  const available =
    fields.get("MemAvailable") ??
    (fields.get("MemFree") ?? 0) +
      (fields.get("Buffers") ?? 0) +
      (fields.get("Cached") ?? 0);

  const usedBytes = Math.max(0, Math.min(totalBytes, totalBytes - available));
  const swapTotalBytes = fields.get("SwapTotal") ?? 0;
  const swapFreeBytes = fields.get("SwapFree") ?? swapTotalBytes;
  const swapUsedBytes = Math.max(0, swapTotalBytes - swapFreeBytes);

  return {
    usedBytes,
    totalBytes,
    percent: clampPercent((usedBytes / totalBytes) * 100),
    swapUsedBytes,
    swapTotalBytes,
  };
}

function parseSizeUnitToBytes(value: number, unit: string): number {
  const u = unit.toUpperCase();
  if (u === "G" || u === "GB" || u === "GIB") return value * 1024 ** 3;
  if (u === "M" || u === "MB" || u === "MIB") return value * 1024 ** 2;
  if (u === "K" || u === "KB" || u === "KIB") return value * 1024;
  if (u === "T" || u === "TB" || u === "TIB") return value * 1024 ** 4;
  return value;
}

export function parseDarwinSwapUsage(text: string): {
  swapUsedBytes: number;
  swapTotalBytes: number;
} {
  const totalMatch = /total\s*=\s*([0-9.]+)\s*([KMGT]?B?)/i.exec(text);
  const usedMatch = /used\s*=\s*([0-9.]+)\s*([KMGT]?B?)/i.exec(text);
  const swapTotalBytes = totalMatch
    ? Math.round(parseSizeUnitToBytes(Number(totalMatch[1]), totalMatch[2]!))
    : 0;
  const swapUsedBytes = usedMatch
    ? Math.round(parseSizeUnitToBytes(Number(usedMatch[1]), usedMatch[2]!))
    : 0;
  return {
    swapUsedBytes: Math.max(0, swapUsedBytes),
    swapTotalBytes: Math.max(0, swapTotalBytes),
  };
}

export function parseDarwinVmStat(
  vmStatText: string,
  totalBytes: number,
  swapText = "",
): {
  usedBytes: number;
  totalBytes: number;
  percent: number;
  swapUsedBytes: number;
  swapTotalBytes: number;
} | null {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return null;

  const pageSizeMatch = /page size of (\d+) bytes/i.exec(vmStatText);
  const pageSize = pageSizeMatch ? Number(pageSizeMatch[1]) : 4096;

  const pages = new Map<string, number>();
  for (const line of vmStatText.split("\n")) {
    const match = /^"?([^":]+)"?:\s+(\d+)\.?/.exec(line.trim());
    if (match) {
      pages.set(match[1]!.toLowerCase(), Number(match[2]!));
    }
  }

  // Matches Activity Monitor's "Memory Used" = App (Anonymous - Purgeable) + Wired + Compressed.
  const anonymous = pages.get("anonymous pages");
  const wired = pages.get("pages wired down") ?? 0;
  const compressed = pages.get("pages occupied by compressor") ?? 0;
  const purgeable = pages.get("pages purgeable") ?? 0;

  let usedBytes: number;
  if (anonymous !== undefined) {
    const appPages = Math.max(0, anonymous - purgeable);
    usedBytes = (appPages + wired + compressed) * pageSize;
  } else {
    const active = pages.get("pages active") ?? 0;
    usedBytes = (active + wired + compressed) * pageSize;
  }

  usedBytes = Math.max(0, Math.min(totalBytes, usedBytes));
  const { swapUsedBytes, swapTotalBytes } = parseDarwinSwapUsage(swapText);

  return {
    usedBytes,
    totalBytes,
    percent: clampPercent((usedBytes / totalBytes) * 100),
    swapUsedBytes,
    swapTotalBytes,
  };
}

export function parseIoregGpu(text: string): GpuStats | null {
  const modelMatch = /"model"\s*=\s*"([^"]+)"/.exec(text);
  const utilMatch = /"Device Utilization %"\s*=\s*(\d+)/.exec(text);
  if (!modelMatch && !utilMatch) return null;

  return {
    name: modelMatch?.[1] ?? null,
    percent: utilMatch ? clampPercent(Number(utilMatch[1])) : null,
    tempC: null,
    vramUsedBytes: null,
    vramTotalBytes: null,
    vramPercent: null,
    powerWatts: null,
    state: "active",
  };
}

export function parsePmsetBattery(text: string): BatteryStats | null {
  const pctMatch = /(\d+)%/.exec(text);
  if (!pctMatch) return null;

  const lower = text.toLowerCase();
  const pluggedIn =
    lower.includes("ac power") ||
    lower.includes("ac attached") ||
    lower.includes("charging");
  const charging =
    lower.includes("; charging") && !lower.includes("not charging");

  return {
    percent: clampPercent(Number(pctMatch[1])),
    charging,
    pluggedIn,
  };
}

export function parseNvidiaSmiOutput(output: string): {
  gpu: GpuStats;
  unifiedMemory: boolean;
} | null {
  const lines = output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  // Pick the first valid GPU line (or aggregate multi-GPU if needed later).
  for (const line of lines) {
    const parts = line.split(",").map((part) => part.trim());
    if (parts.length < 5) continue;

    const name = parts[0] && parts[0] !== "[N/A]" ? parts[0] : null;

    const parseNum = (raw: string | undefined): number | null => {
      if (!raw || raw.includes("N/A") || raw.includes("Not Supported")) {
        return null;
      }
      const match = /-?\d+(?:\.\d+)?/.exec(raw);
      if (!match) return null;
      const value = Number(match[0]);
      return Number.isFinite(value) ? value : null;
    };

    const util = parseNum(parts[1]);
    const memUsedMiB = parseNum(parts[2]);
    const memTotalMiB = parseNum(parts[3]);
    const temp = parseNum(parts[4]);
    const powerRaw = parseNum(parts[5]);

    // Guard against bogus D3cold wake-up power readings (> 1000W on a single GPU).
    const powerWatts =
      powerRaw !== null && powerRaw >= 0 && powerRaw <= 1000
        ? round1(powerRaw)
        : null;

    const hasDiscreteVram =
      memUsedMiB !== null && memTotalMiB !== null && memTotalMiB > 0;
    const vramUsedBytes = hasDiscreteVram
      ? Math.round(memUsedMiB * 1024 * 1024)
      : null;
    const vramTotalBytes = hasDiscreteVram
      ? Math.round(memTotalMiB * 1024 * 1024)
      : null;
    const vramPercent =
      hasDiscreteVram && vramUsedBytes !== null && vramTotalBytes !== null
        ? clampPercent((vramUsedBytes / vramTotalBytes) * 100)
        : null;

    const unifiedMemory =
      !hasDiscreteVram &&
      Boolean(parts[2]?.includes("N/A")) &&
      Boolean(parts[3]?.includes("N/A"));

    return {
      gpu: {
        name,
        percent: util !== null ? clampPercent(util) : null,
        tempC: temp !== null && temp > -20 && temp < 150 ? round1(temp) : null,
        vramUsedBytes,
        vramTotalBytes,
        vramPercent,
        powerWatts,
        state: "active",
      },
      unifiedMemory,
    };
  }

  return null;
}

export interface ParsedMacmonData {
  cpuPercent: number | null;
  cpuTempC: number | null;
  memory: {
    usedBytes: number;
    totalBytes: number;
    percent: number;
    swapUsedBytes: number;
    swapTotalBytes: number;
  } | null;
  gpu: GpuStats | null;
  battery: BatteryStats | null;
  power: PowerStats | null;
}

export function parseMacmonSample(jsonText: string): ParsedMacmonData | null {
  const firstLine = jsonText
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.startsWith("{"));
  if (!firstLine) return null;

  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(firstLine) as Record<string, unknown>;
  } catch {
    return null;
  }

  const num = (v: unknown): number | null =>
    typeof v === "number" && Number.isFinite(v) ? v : null;

  const cpuRatio = num(raw.cpu_active_ratio) ?? num(raw.cpu_usage_pct);
  const cpuPercent = cpuRatio !== null ? clampPercent(cpuRatio * 100) : null;

  const tempObj =
    raw.temp && typeof raw.temp === "object"
      ? (raw.temp as Record<string, unknown>)
      : null;
  const cpuTempRaw = num(tempObj?.cpu_temp_avg);
  const gpuTempRaw = num(tempObj?.gpu_temp_avg);
  const cpuTempC =
    cpuTempRaw !== null && cpuTempRaw > 0 && cpuTempRaw < 150
      ? round1(cpuTempRaw)
      : null;
  const gpuTempC =
    gpuTempRaw !== null && gpuTempRaw > 0 && gpuTempRaw < 150
      ? round1(gpuTempRaw)
      : null;

  const memObj =
    raw.memory && typeof raw.memory === "object"
      ? (raw.memory as Record<string, unknown>)
      : null;
  const ramTotal = num(memObj?.ram_total);
  const ramUsage = num(memObj?.ram_usage);
  const swapTotal = num(memObj?.swap_total) ?? 0;
  const swapUsage = num(memObj?.swap_usage) ?? 0;

  const memory =
    ramTotal !== null && ramTotal > 0 && ramUsage !== null
      ? {
          usedBytes: Math.max(0, Math.min(ramTotal, ramUsage)),
          totalBytes: ramTotal,
          percent: clampPercent((ramUsage / ramTotal) * 100),
          swapUsedBytes: Math.max(0, swapUsage),
          swapTotalBytes: Math.max(0, swapTotal),
        }
      : null;

  const gpuRatio = num(raw.gpu_active_ratio);
  const gpuPower = num(raw.gpu_power);
  const gpu: GpuStats | null =
    gpuRatio !== null || gpuTempC !== null
      ? {
          name: "Apple GPU",
          percent: gpuRatio !== null ? clampPercent(gpuRatio * 100) : null,
          tempC: gpuTempC,
          vramUsedBytes: null,
          vramTotalBytes: null,
          vramPercent: null,
          powerWatts: gpuPower !== null && gpuPower >= 0 ? round1(gpuPower) : null,
          state: "active",
        }
      : null;

  const battPct = num(raw.battery_percent);
  const battery: BatteryStats | null =
    battPct !== null
      ? {
          percent: clampPercent(battPct),
          charging: raw.battery_charging === true,
          pluggedIn: raw.battery_plugged === true,
        }
      : null;

  const sysPower = num(raw.sys_power) ?? num(raw.all_power);
  const chipPower = num(raw.chip_power);
  const power: PowerStats | null =
    sysPower !== null || chipPower !== null
      ? {
          systemWatts: sysPower !== null && sysPower >= 0 ? round1(sysPower) : null,
          chipWatts: chipPower !== null && chipPower >= 0 ? round1(chipPower) : null,
        }
      : null;

  return { cpuPercent, cpuTempC, memory, gpu, battery, power };
}

export function pickLinuxCpuTempC(sensors: readonly HwmonSensor[]): number | null {
  const valid = sensors.filter(
    (s) => Number.isFinite(s.tempC) && s.tempC > 0 && s.tempC < 150,
  );
  if (valid.length === 0) return null;

  const priorityMatch = (predicate: (s: HwmonSensor) => boolean): number | null => {
    const matched = valid.filter(predicate);
    if (matched.length === 0) return null;
    return round1(Math.max(...matched.map((s) => s.tempC)));
  };

  // 1. Intel package / AMD Tctl/Tdie
  const exactPkg = priorityMatch(
    (s) =>
      ["coretemp", "k10temp", "zenpower", "fam15h_power"].includes(
        s.hwmonName.toLowerCase(),
      ) && /^(package id 0|tctl|tdie)$/i.test(s.label.trim()),
  );
  if (exactPkg !== null) return exactPkg;

  // 2. Any coretemp / k10temp / cpu_thermal / x86_pkg_temp reading
  const cpuDriver = priorityMatch((s) =>
    ["coretemp", "k10temp", "zenpower", "cpu_thermal", "x86_pkg_temp", "soc_thermal"].includes(
      s.hwmonName.toLowerCase(),
    ),
  );
  if (cpuDriver !== null) return cpuDriver;

  // 3. Fallback to acpitz (e.g., DGX Spark GB10 exposes ACPI thermal zones)
  const acpitz = valid.filter((s) => s.hwmonName.toLowerCase() === "acpitz");
  if (acpitz.length > 0) {
    const avg = acpitz.reduce((sum, s) => sum + s.tempC, 0) / acpitz.length;
    return round1(avg);
  }

  return null;
}

function execFileText(
  file: string,
  args: string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<string | null> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(null);
      return;
    }
    execFile(
      file,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 256 * 1024,
        encoding: "utf8",
        signal,
      },
      (error, stdout) => {
        if (error && !stdout) {
          resolve(null);
          return;
        }
        resolve(stdout);
      },
    );
  });
}

async function findExecutable(candidates: string[]): Promise<string | null> {
  const pathDirs = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  const fullList: string[] = [];

  for (const candidate of candidates) {
    if (candidate.includes("/")) {
      fullList.push(candidate);
    } else {
      for (const dir of pathDirs) {
        fullList.push(join(dir, candidate));
      }
    }
  }

  for (const filePath of new Set(fullList)) {
    try {
      await access(filePath, constants.X_OK);
      return filePath;
    } catch {
      // try next
    }
  }
  return null;
}

async function readDiskStats(
  preferredPath: string | null | undefined,
): Promise<MachineStats["disk"]> {
  const candidates = [preferredPath, os.homedir(), "/"].filter(
    (p): p is string => typeof p === "string" && p.length > 0,
  );

  for (const target of new Set(candidates)) {
    try {
      const info = await statfs(target);
      const blockSize = Number(info.bsize);
      const totalBytes = Number(info.blocks) * blockSize;
      const freeBytes = Number(info.bfree) * blockSize;
      const availBytes = Number(info.bavail) * blockSize;
      if (!Number.isFinite(totalBytes) || totalBytes <= 0) continue;

      // Use total - available (matching df / macOS Finder / t3code usable capacity feel)
      // clamped within [0, totalBytes].
      const usedBytes = Math.max(
        0,
        Math.min(totalBytes, totalBytes - Math.min(freeBytes, availBytes)),
      );
      return {
        usedBytes,
        totalBytes,
        percent: clampPercent((usedBytes / totalBytes) * 100),
        path: target,
      };
    } catch {
      // fallback to next path
    }
  }
  return null;
}

async function readLinuxHwmonSensors(): Promise<HwmonSensor[]> {
  const sensors: HwmonSensor[] = [];

  try {
    const hwmonDirs = await readdir("/sys/class/hwmon");
    await Promise.all(
      hwmonDirs.map(async (dir) => {
        const base = join("/sys/class/hwmon", dir);
        let name = "";
        try {
          name = (await readFile(join(base, "name"), "utf8")).trim();
        } catch {
          return;
        }
        let entries: string[];
        try {
          entries = await readdir(base);
        } catch {
          return;
        }
        const tempInputs = entries.filter((e) => /^temp\d+_input$/.test(e));
        await Promise.all(
          tempInputs.map(async (inputFile) => {
            const prefix = inputFile.replace(/_input$/, "");
            try {
              const rawVal = (
                await readFile(join(base, inputFile), "utf8")
              ).trim();
              const milliC = Number(rawVal);
              if (!Number.isFinite(milliC) || milliC <= 0) return;
              let label = prefix;
              try {
                label = (
                  await readFile(join(base, `${prefix}_label`), "utf8")
                ).trim();
              } catch {
                // optional label
              }
              sensors.push({
                hwmonName: name,
                label,
                tempC: milliC / 1000,
              });
            } catch {
              // ignore unreadable sensor
            }
          }),
        );
      }),
    );
  } catch {
    // /sys/class/hwmon absent (e.g. WSL)
  }

  if (sensors.length > 0) return sensors;

  // Fallback to /sys/class/thermal/thermal_zone*
  try {
    const thermalEntries = await readdir("/sys/class/thermal");
    const zones = thermalEntries.filter((e) => e.startsWith("thermal_zone"));
    await Promise.all(
      zones.map(async (zone) => {
        const base = join("/sys/class/thermal", zone);
        try {
          const [type, rawTemp] = await Promise.all([
            readFile(join(base, "type"), "utf8"),
            readFile(join(base, "temp"), "utf8"),
          ]);
          const milliC = Number(rawTemp.trim());
          if (!Number.isFinite(milliC) || milliC <= 0) return;
          sensors.push({
            hwmonName: type.trim(),
            label: zone,
            tempC: milliC / 1000,
          });
        } catch {
          // ignore
        }
      }),
    );
  } catch {
    // ignore
  }

  return sensors;
}

async function readLinuxBattery(): Promise<BatteryStats | null> {
  try {
    const entries = await readdir("/sys/class/power_supply");
    const bat = entries.find((e) => e.startsWith("BAT"));
    if (!bat) return null;
    const base = join("/sys/class/power_supply", bat);
    const [capRaw, statusRaw] = await Promise.all([
      readFile(join(base, "capacity"), "utf8"),
      readFile(join(base, "status"), "utf8").catch(() => ""),
    ]);
    const percent = Number(capRaw.trim());
    if (!Number.isFinite(percent)) return null;
    const status = statusRaw.trim().toLowerCase();
    const charging = status === "charging";
    const pluggedIn =
      charging || status === "full" || status === "not charging";
    return {
      percent: clampPercent(percent),
      charging,
      pluggedIn,
    };
  } catch {
    return null;
  }
}

async function areAllLinuxNvidiaGpusSuspended(): Promise<boolean> {
  try {
    const pciDirs = await readdir("/sys/bus/pci/devices");
    const statuses: string[] = [];
    await Promise.all(
      pciDirs.map(async (dir) => {
        const base = join("/sys/bus/pci/devices", dir);
        try {
          const vendor = (await readFile(join(base, "vendor"), "utf8")).trim();
          if (vendor !== "0x10de") return;
          const pciClass = (await readFile(join(base, "class"), "utf8")).trim();
          // 0x03xxxx = Display controller (VGA / 3D controller)
          if (!pciClass.startsWith("0x03")) return;
          const status = (
            await readFile(join(base, "power/runtime_status"), "utf8")
          ).trim();
          statuses.push(status);
        } catch {
          // ignore
        }
      }),
    );
    return (
      statuses.length > 0 && statuses.every((status) => status === "suspended")
    );
  } catch {
    return false;
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function createStatsCollector() {
  let prevCpu: CpuTimes[] | null = null;
  let nvidiaSmiPath: string | null | undefined;
  let macmonPath: string | null | undefined;

  async function sampleCpuPercent(signal?: AbortSignal): Promise<{
    percent: number;
    cores: number;
  }> {
    const first = os.cpus().map((cpu) => cpu.times);
    const cores = Math.max(1, first.length);

    if (prevCpu !== null && prevCpu.length === first.length) {
      const percent = computeCpuPercent(prevCpu, first);
      prevCpu = first;
      return { percent, cores };
    }

    // First sample on a freshly started worker: take a brief 150ms delta.
    await sleep(150, signal);
    const second = os.cpus().map((cpu) => cpu.times);
    const percent = computeCpuPercent(first, second);
    prevCpu = second;
    return { percent, cores };
  }

  async function sampleDarwin(
    diskPath: string | null | undefined,
    signal?: AbortSignal,
  ): Promise<MachineStats> {
    if (macmonPath === undefined) {
      macmonPath = await findExecutable([
        "/opt/homebrew/bin/macmon",
        "/usr/local/bin/macmon",
        "macmon",
      ]);
    }

    const cores = Math.max(1, os.cpus().length);
    const [load1m, load5m, load15m] = os.loadavg();
    const diskPromise = readDiskStats(diskPath);

    if (macmonPath) {
      const raw = await execFileText(
        macmonPath,
        ["pipe", "-s", "1", "-i", "200"],
        2500,
        signal,
      );
      const parsed = raw ? parseMacmonSample(raw) : null;
      if (parsed && parsed.memory) {
        const cpuPercent =
          parsed.cpuPercent ?? (await sampleCpuPercent(signal)).percent;
        return {
          collectedAtMs: Date.now(),
          platform: "darwin",
          cpu: {
            percent: cpuPercent,
            cores,
            tempC: parsed.cpuTempC,
            load1m: round1(load1m),
            load5m: round1(load5m),
            load15m: round1(load15m),
          },
          memory: {
            ...parsed.memory,
            unified: true,
          },
          disk: await diskPromise,
          gpu: parsed.gpu,
          battery: parsed.battery,
          power: parsed.power,
        };
      }
    }

    // Fallback when macmon is not installed
    const [cpu, vmStatText, swapText, ioregText, pmsetText, disk] =
      await Promise.all([
        sampleCpuPercent(signal),
        execFileText("/usr/bin/vm_stat", [], 1500, signal),
        execFileText("/usr/sbin/sysctl", ["-n", "vm.swapusage"], 1500, signal),
        execFileText(
          "/usr/sbin/ioreg",
          ["-r", "-d", "1", "-w", "0", "-c", "IOAccelerator"],
          2000,
          signal,
        ),
        execFileText("/usr/bin/pmset", ["-g", "batt"], 1500, signal),
        diskPromise,
      ]);

    const totalMem = os.totalmem();
    const parsedMem = vmStatText
      ? parseDarwinVmStat(vmStatText, totalMem, swapText ?? "")
      : null;
    const fallbackUsed = Math.max(0, totalMem - os.freemem());

    return {
      collectedAtMs: Date.now(),
      platform: "darwin",
      cpu: {
        percent: cpu.percent,
        cores: cpu.cores,
        tempC: null,
        load1m: round1(load1m),
        load5m: round1(load5m),
        load15m: round1(load15m),
      },
      memory: parsedMem
        ? { ...parsedMem, unified: true }
        : {
            usedBytes: fallbackUsed,
            totalBytes: totalMem,
            percent: clampPercent((fallbackUsed / totalMem) * 100),
            unified: true,
            swapUsedBytes: 0,
            swapTotalBytes: 0,
          },
      disk,
      gpu: ioregText ? parseIoregGpu(ioregText) : null,
      battery: pmsetText ? parsePmsetBattery(pmsetText) : null,
      power: null,
    };
  }

  async function sampleLinux(
    diskPath: string | null | undefined,
    signal?: AbortSignal,
  ): Promise<MachineStats> {
    if (nvidiaSmiPath === undefined) {
      nvidiaSmiPath = await findExecutable([
        "nvidia-smi",
        "/usr/bin/nvidia-smi",
        "/usr/lib/wsl/lib/nvidia-smi",
      ]);
    }

    const [load1m, load5m, load15m] = os.loadavg();

    const gpuPromise = (async (): Promise<{
      gpu: GpuStats;
      unifiedMemory: boolean;
    } | null> => {
      if (!nvidiaSmiPath) return null;
      if (await areAllLinuxNvidiaGpusSuspended()) {
        return {
          gpu: {
            name: null,
            percent: 0,
            tempC: null,
            vramUsedBytes: null,
            vramTotalBytes: null,
            vramPercent: null,
            powerWatts: null,
            state: "sleeping",
          },
          unifiedMemory: false,
        };
      }
      const out = await execFileText(
        nvidiaSmiPath,
        [
          "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw",
          "--format=csv,noheader",
        ],
        3000,
        signal,
      );
      return out ? parseNvidiaSmiOutput(out) : null;
    })();

    const [cpu, meminfoText, disk, sensors, battery, gpuResult] =
      await Promise.all([
        sampleCpuPercent(signal),
        readFile("/proc/meminfo", "utf8").catch(() => ""),
        readDiskStats(diskPath),
        readLinuxHwmonSensors(),
        readLinuxBattery(),
        gpuPromise,
      ]);

    const parsedMem = meminfoText ? parseLinuxMeminfo(meminfoText) : null;
    const totalMem = os.totalmem();
    const fallbackUsed = Math.max(0, totalMem - os.freemem());

    const gpuPower = gpuResult?.gpu.powerWatts ?? null;

    return {
      collectedAtMs: Date.now(),
      platform: "linux",
      cpu: {
        percent: cpu.percent,
        cores: cpu.cores,
        tempC: pickLinuxCpuTempC(sensors),
        load1m: round1(load1m),
        load5m: round1(load5m),
        load15m: round1(load15m),
      },
      memory: parsedMem
        ? {
            ...parsedMem,
            unified: gpuResult?.unifiedMemory === true,
          }
        : {
            usedBytes: fallbackUsed,
            totalBytes: totalMem,
            percent: clampPercent((fallbackUsed / totalMem) * 100),
            unified: gpuResult?.unifiedMemory === true,
            swapUsedBytes: 0,
            swapTotalBytes: 0,
          },
      disk,
      gpu: gpuResult?.gpu ?? null,
      battery,
      power:
        gpuPower !== null
          ? { systemWatts: null, chipWatts: gpuPower }
          : null,
    };
  }

  async function sampleGeneric(
    diskPath: string | null | undefined,
    signal?: AbortSignal,
  ): Promise<MachineStats> {
    const [cpu, disk] = await Promise.all([
      sampleCpuPercent(signal),
      readDiskStats(diskPath),
    ]);
    const totalMem = os.totalmem();
    const usedBytes = Math.max(0, totalMem - os.freemem());
    return {
      collectedAtMs: Date.now(),
      platform: process.platform === "win32" ? "win32" : "other",
      cpu: {
        percent: cpu.percent,
        cores: cpu.cores,
        tempC: null,
        load1m: null,
        load5m: null,
        load15m: null,
      },
      memory: {
        usedBytes,
        totalBytes: totalMem,
        percent: clampPercent((usedBytes / totalMem) * 100),
        unified: false,
        swapUsedBytes: 0,
        swapTotalBytes: 0,
      },
      disk,
      gpu: null,
      battery: null,
      power: null,
    };
  }

  return {
    sample(
      input: { diskPath?: string | null },
      signal?: AbortSignal,
    ): Promise<MachineStats> {
      if (process.platform === "darwin") {
        return sampleDarwin(input.diskPath, signal);
      }
      if (process.platform === "linux") {
        return sampleLinux(input.diskPath, signal);
      }
      return sampleGeneric(input.diskPath, signal);
    },
  };
}
