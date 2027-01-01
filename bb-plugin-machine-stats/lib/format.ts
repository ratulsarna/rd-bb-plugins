import type { BatteryStats, MachineStats } from "../contract";

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;
const TB = GB * 1024;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes >= TB) {
    const val = bytes / TB;
    return `${val >= 100 ? Math.round(val) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} TB`;
  }
  if (bytes >= GB) {
    const val = bytes / GB;
    return `${val >= 100 ? Math.round(val) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} GB`;
  }
  if (bytes >= MB) {
    const val = bytes / MB;
    return `${val >= 100 ? Math.round(val) : val >= 10 ? val.toFixed(1) : val.toFixed(0)} MB`;
  }
  if (bytes >= KB) {
    return `${Math.round(bytes / KB)} KB`;
  }
  return `${Math.round(bytes)} B`;
}

export function formatBytesPair(usedBytes: number, totalBytes: number): string {
  return `${formatBytes(usedBytes)} / ${formatBytes(totalBytes)}`;
}

export function formatBytesCompactPair(
  usedBytes: number,
  totalBytes: number,
): string {
  const used = formatBytes(usedBytes);
  const total = formatBytes(totalBytes);
  const usedParts = used.split(" ");
  const totalParts = total.split(" ");
  if (usedParts.length === 2 && totalParts.length === 2 && usedParts[1] === totalParts[1]) {
    return `${usedParts[0]} / ${totalParts[0]} ${totalParts[1]}`;
  }
  return `${used} / ${total}`;
}

export function formatPercent(percent: number): string {
  if (!Number.isFinite(percent)) return "0%";
  return `${Math.round(Math.max(0, Math.min(100, percent)))}%`;
}

export function formatTemp(tempC: number): string {
  return `${Math.round(tempC)}°C`;
}

export function formatWatts(watts: number): string {
  if (!Number.isFinite(watts) || watts < 0) return "0 W";
  return watts >= 100 ? `${Math.round(watts)} W` : `${watts.toFixed(1)} W`;
}

export function formatBattery(battery: BatteryStats): string {
  const pct = formatPercent(battery.percent);
  if (battery.charging) return `${pct} · Charging`;
  if (battery.pluggedIn) return `${pct} · AC`;
  return pct;
}

export function formatLoad(cpu: MachineStats["cpu"]): string | null {
  if (cpu.load1m === null) return null;
  const parts = [cpu.load1m, cpu.load5m, cpu.load15m]
    .filter((v): v is number => v !== null)
    .map((v) => v.toFixed(2));
  return parts.join(" ");
}

export function formatSummaryLine(
  stats: MachineStats,
  options: { showTemps?: boolean } = {},
): string {
  const parts: string[] = [];
  const cpuTemp =
    options.showTemps && stats.cpu.tempC !== null
      ? ` ${formatTemp(stats.cpu.tempC)}`
      : "";
  parts.push(`CPU ${formatPercent(stats.cpu.percent)}${cpuTemp}`);
  parts.push(`RAM ${formatPercent(stats.memory.percent)}`);
  if (stats.gpu) {
    if (stats.gpu.state === "sleeping") {
      parts.push("GPU sleeping");
    } else if (stats.gpu.percent !== null) {
      const gpuTemp =
        options.showTemps && stats.gpu.tempC !== null
          ? ` ${formatTemp(stats.gpu.tempC)}`
          : "";
      parts.push(`GPU ${formatPercent(stats.gpu.percent)}${gpuTemp}`);
    }
  }
  return parts.join(" · ");
}
