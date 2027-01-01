import { useCallback, useEffect, useRef, useState } from "react";
import {
  experimental_InfoSection as InfoSection,
  experimental_useEnvironment,
  experimental_useTabVisible,
  experimental_useThread,
  useRpc,
  useSettings,
  type ExperimentalThreadContextCardProps,
  type ExperimentalThreadContextSegmentInput,
  type ExperimentalThreadContextSegmentProps,
  type ExperimentalThreadEnvironment,
  type ExperimentalThreadInfoProps,
} from "@get-bb/plugin-sdk/app";
import type {
  HostStatsResult,
  MachineStats,
  MachineStatsSettings,
} from "../contract";
import { DEFAULT_SETTINGS } from "../contract";
import type { rpcContract } from "../server";
import { Icon } from "@/components/ui/icon";
import {
  formatBattery,
  formatBytesCompactPair,
  formatLoad,
  formatPercent,
  formatSummaryLine,
  formatTemp,
  formatWatts,
} from "@/lib/format";
import { cn } from "@/lib/utils";

function useResolvedSettings(): MachineStatsSettings {
  const { values } = useSettings();
  const v = values ?? {};
  const refresh =
    typeof v.refreshIntervalSeconds === "number" &&
    Number.isFinite(v.refreshIntervalSeconds)
      ? Math.max(1, Math.min(60, Math.round(v.refreshIntervalSeconds)))
      : DEFAULT_SETTINGS.refreshIntervalSeconds;

  return {
    refreshIntervalSeconds: refresh,
    showTemps:
      typeof v.showTemps === "boolean"
        ? v.showTemps
        : DEFAULT_SETTINGS.showTemps,
    showBattery:
      typeof v.showBattery === "boolean"
        ? v.showBattery
        : DEFAULT_SETTINGS.showBattery,
    showPower:
      typeof v.showPower === "boolean"
        ? v.showPower
        : DEFAULT_SETTINGS.showPower,
    showSwap:
      typeof v.showSwap === "boolean"
        ? v.showSwap
        : DEFAULT_SETTINGS.showSwap,
    showLoad:
      typeof v.showLoad === "boolean"
        ? v.showLoad
        : DEFAULT_SETTINGS.showLoad,
  };
}

interface ResolvedTarget {
  status: "loading" | "ready" | "none";
  hostId: string | null;
  hostName: string | null;
  diskPath: string | null;
  connected: boolean;
  unavailableLabel: string | null;
}

function useThreadMachineTarget(
  threadId: string,
  environment: ExperimentalThreadEnvironment | null,
): ResolvedTarget {
  // For server-hosted threads without a direct environment, fall back to the
  // thread's primary work environment if one exists.
  const needsThreadLookup = environment === null;
  const threadState = experimental_useThread(needsThreadLookup ? threadId : "");
  const fallbackEnvId =
    needsThreadLookup && threadState.status === "ready"
      ? (threadState.thread.workEnvironmentIds?.[0] ?? "")
      : "";
  const envId = environment?.id ?? fallbackEnvId;
  const envState = experimental_useEnvironment(envId);

  if (!envId) {
    if (needsThreadLookup && threadState.status === "loading") {
      return {
        status: "loading",
        hostId: null,
        hostName: null,
        diskPath: null,
        connected: false,
        unavailableLabel: null,
      };
    }
    return {
      status: "none",
      hostId: null,
      hostName: null,
      diskPath: null,
      connected: false,
      unavailableLabel: null,
    };
  }

  if (envState.status === "loading") {
    return {
      status: "loading",
      hostId: null,
      hostName: null,
      diskPath: null,
      connected: false,
      unavailableLabel: null,
    };
  }

  if (envState.status !== "ready") {
    return {
      status: "none",
      hostId: null,
      hostName: null,
      diskPath: null,
      connected: false,
      unavailableLabel: null,
    };
  }

  const env = envState.environment;
  if (!env.host) {
    return {
      status: "none",
      hostId: null,
      hostName: null,
      diskPath: null,
      connected: false,
      unavailableLabel: null,
    };
  }
  return {
    status: "ready",
    hostId: env.host.id,
    hostName: env.host.name,
    diskPath: env.path ?? null,
    connected: env.host.connected,
    unavailableLabel: env.unavailableLabel ?? null,
  };
}

function useHostStats(
  target: ResolvedTarget,
  options: { enabled: boolean; refreshIntervalSeconds: number },
) {
  const rpc = useRpc<typeof rpcContract>();
  const [result, setResult] = useState<HostStatsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [isDocumentVisible, setIsDocumentVisible] = useState(() =>
    typeof document === "undefined" ? true : !document.hidden,
  );
  const requestSeqRef = useRef(0);

  const canPoll =
    options.enabled &&
    isDocumentVisible &&
    target.status === "ready" &&
    target.hostId !== null &&
    target.connected &&
    target.unavailableLabel === null;

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibility = () => setIsDocumentVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const fetchOnce = useCallback(
    async (refresh = false) => {
      if (!target.hostId) return;
      const seq = ++requestSeqRef.current;
      setLoading((prev) => prev || result === null);
      try {
        const next = await rpc.call("getHostStats", {
          hostId: target.hostId,
          diskPath: target.diskPath,
          ...(refresh ? { refresh: true } : {}),
        });
        if (requestSeqRef.current === seq) {
          setResult(next);
        }
      } catch {
        if (requestSeqRef.current === seq) {
          setResult((prev) =>
            prev ?? {
              hostId: target.hostId!,
              hostName: target.hostName,
              status: "error",
              stats: null,
              message: "Could not read machine stats",
              fetchedAtMs: Date.now(),
            },
          );
        }
      } finally {
        if (requestSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rpc, target.hostId, target.diskPath, target.hostName],
  );

  // Reset cached state when switching threads/machines.
  useEffect(() => {
    requestSeqRef.current += 1;
    setResult(null);
    setLoading(false);
  }, [target.hostId, target.diskPath]);

  useEffect(() => {
    if (!canPoll) return;
    let active = true;
    const run = () => {
      if (active) void fetchOnce(false);
    };
    run();
    const timer = window.setInterval(
      run,
      Math.max(1000, options.refreshIntervalSeconds * 1000),
    );
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [canPoll, fetchOnce, options.refreshIntervalSeconds]);

  return {
    result,
    loading,
    refresh: () => void fetchOnce(true),
  };
}

function barFillClass(percent: number | null): string {
  if (percent === null || percent <= 0) return "bg-foreground/30";
  if (percent >= 90) return "bg-destructive";
  if (percent >= 75) return "bg-primary";
  return "bg-foreground/65";
}

function StatMeterRow({
  label,
  percent,
  value,
  title,
  muted,
}: {
  label: string;
  percent: number | null;
  value: string;
  title?: string;
  muted?: boolean;
}) {
  const clamped =
    percent === null ? 0 : Math.max(0, Math.min(100, percent));

  return (
    <div
      className="flex items-center gap-2 py-0.5 text-[11px] leading-4"
      title={title}
    >
      <span className="w-[3.25rem] shrink-0 text-muted-foreground">
        {label}
      </span>
      <div
        className="h-1 min-w-5 flex-1 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent === null ? undefined : Math.round(clamped)}
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-300",
            barFillClass(percent),
          )}
          style={{ width: `${clamped}%` }}
        />
      </div>
      <span
        className={cn(
          "shrink-0 text-right font-mono text-[11px] tabular-nums",
          muted ? "text-muted-foreground" : "text-foreground",
        )}
      >
        {value}
      </span>
    </div>
  );
}

function StatTextRow({
  label,
  value,
  title,
}: {
  label: string;
  value: string;
  title?: string;
}) {
  return (
    <div
      className="flex items-center justify-between gap-2 py-0.5 text-[11px] leading-4"
      title={title}
    >
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="truncate text-right font-mono text-[11px] tabular-nums text-foreground">
        {value}
      </span>
    </div>
  );
}

function formatPowerValue(stats: MachineStats): string | null {
  const sys = stats.power?.systemWatts ?? null;
  const chip = stats.power?.chipWatts ?? null;
  if (sys !== null && chip !== null) {
    return `${formatWatts(chip)} · ${formatWatts(sys)}`;
  }
  if (sys !== null) return formatWatts(sys);
  if (chip !== null) return formatWatts(chip);
  if (stats.gpu?.powerWatts !== null && stats.gpu?.powerWatts !== undefined) {
    return formatWatts(stats.gpu.powerWatts);
  }
  return null;
}

export function MachineStatsList({
  stats,
  settings,
}: {
  stats: MachineStats;
  settings: MachineStatsSettings;
}) {
  const cpuTemp =
    settings.showTemps && stats.cpu.tempC !== null
      ? ` · ${formatTemp(stats.cpu.tempC)}`
      : "";
  const cpuValue = `${formatPercent(stats.cpu.percent)}${cpuTemp}`;

  const memValue = formatBytesCompactPair(
    stats.memory.usedBytes,
    stats.memory.totalBytes,
  );

  const diskValue = stats.disk
    ? formatBytesCompactPair(stats.disk.usedBytes, stats.disk.totalBytes)
    : null;

  const gpu = stats.gpu;
  const hasDiscreteVram =
    gpu !== null &&
    gpu.state === "active" &&
    gpu.vramUsedBytes !== null &&
    gpu.vramTotalBytes !== null;

  const swapPercent =
    stats.memory.swapTotalBytes > 0
      ? (stats.memory.swapUsedBytes / stats.memory.swapTotalBytes) * 100
      : 0;

  const powerValue = settings.showPower ? formatPowerValue(stats) : null;
  const loadValue = settings.showLoad ? formatLoad(stats.cpu) : null;

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <StatMeterRow
        label="CPU"
        percent={stats.cpu.percent}
        value={cpuValue}
        title={`${stats.cpu.cores} cores`}
      />
      <StatMeterRow
        label="Memory"
        percent={stats.memory.percent}
        value={memValue}
        title={
          stats.memory.unified
            ? `Unified memory (${formatPercent(stats.memory.percent)})`
            : `RAM (${formatPercent(stats.memory.percent)})`
        }
      />
      {stats.disk && diskValue && (
        <StatMeterRow
          label="Disk"
          percent={stats.disk.percent}
          value={diskValue}
          title={`${stats.disk.path} (${formatPercent(stats.disk.percent)})`}
        />
      )}
      {gpu &&
        (gpu.state === "sleeping" ? (
          <StatMeterRow
            label="GPU"
            percent={0}
            value="Sleeping"
            title="Discrete GPU is suspended (D3cold)"
            muted
          />
        ) : (
          <StatMeterRow
            label="GPU"
            percent={gpu.percent}
            value={`${gpu.percent !== null ? formatPercent(gpu.percent) : "n/a"}${
              settings.showTemps && gpu.tempC !== null
                ? ` · ${formatTemp(gpu.tempC)}`
                : ""
            }`}
            title={gpu.name ?? "GPU"}
          />
        ))}
      {hasDiscreteVram &&
        gpu.vramUsedBytes !== null &&
        gpu.vramTotalBytes !== null && (
          <StatMeterRow
            label="VRAM"
            percent={gpu.vramPercent}
            value={formatBytesCompactPair(
              gpu.vramUsedBytes,
              gpu.vramTotalBytes,
            )}
            title={gpu.name ? `${gpu.name} VRAM` : "GPU VRAM"}
          />
        )}
      {settings.showSwap && stats.memory.swapTotalBytes > 0 && (
        <StatMeterRow
          label="Swap"
          percent={swapPercent}
          value={formatBytesCompactPair(
            stats.memory.swapUsedBytes,
            stats.memory.swapTotalBytes,
          )}
        />
      )}
      {settings.showBattery && stats.battery && (
        <StatMeterRow
          label="Battery"
          percent={stats.battery.percent}
          value={formatBattery(stats.battery)}
        />
      )}
      {powerValue && (
        <StatTextRow
          label="Power"
          value={powerValue}
          title={
            stats.power?.chipWatts !== null && stats.power?.systemWatts !== null
              ? "Chip / system power draw"
              : "Power draw"
          }
        />
      )}
      {loadValue && (
        <StatTextRow
          label="Load"
          value={loadValue}
          title="1m / 5m / 15m load average"
        />
      )}
    </div>
  );
}

function MachineStatsBody({
  target,
  enabled,
}: {
  target: ResolvedTarget;
  enabled: boolean;
}) {
  const settings = useResolvedSettings();
  const { result, loading, refresh } = useHostStats(target, {
    enabled,
    refreshIntervalSeconds: settings.refreshIntervalSeconds,
  });

  if (target.status === "loading") {
    return (
      <div className="py-1 text-[11px] text-muted-foreground">
        Loading machine…
      </div>
    );
  }

  if (target.unavailableLabel || !target.connected) {
    return (
      <div className="py-1 text-[11px] text-muted-foreground">
        {target.unavailableLabel ?? "Offline"}
      </div>
    );
  }

  if (result?.status === "ok" && result.stats) {
    return <MachineStatsList stats={result.stats} settings={settings} />;
  }

  if (result && result.status !== "ok") {
    return (
      <div className="flex items-center justify-between gap-2 py-1 text-[11px] text-muted-foreground">
        <span className="truncate">{result.message ?? "Unavailable"}</span>
        <button
          type="button"
          onClick={refresh}
          className="shrink-0 text-foreground underline-offset-2 hover:underline"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="py-1 text-[11px] text-muted-foreground">
      {loading ? "Sampling stats…" : "Waiting for stats…"}
    </div>
  );
}

/** Thread Context Card section (upper-right floating card / header popover). */
export function MachineStatsCardSection({
  threadId,
  environment,
}: ExperimentalThreadContextCardProps) {
  const target = useThreadMachineTarget(threadId, environment);
  if (target.status === "none") return null;

  return (
    <InfoSection
      label="Machine"
      trailing={
        target.hostName ? (
          <span className="max-w-[11rem] truncate font-normal text-[11px] text-muted-foreground">
            {target.hostName}
          </span>
        ) : undefined
      }
    >
      <MachineStatsBody target={target} enabled={true} />
    </InfoSection>
  );
}

/** Thread Info tab section (pauses polling when the Info tab is hidden). */
export function MachineStatsInfoSection({
  threadId,
  environment,
}: ExperimentalThreadInfoProps) {
  const target = useThreadMachineTarget(threadId, environment);
  const tabVisible = experimental_useTabVisible();
  if (target.status === "none") return null;

  return (
    <InfoSection
      label="Machine stats"
      trailing={
        target.hostName ? (
          <span className="max-w-[11rem] truncate font-normal text-[11px] text-muted-foreground">
            {target.hostName}
          </span>
        ) : undefined
      }
    >
      <MachineStatsBody target={target} enabled={tabVisible} />
    </InfoSection>
  );
}

/** Banner visibility check for narrow panes / phones / embedded panels. */
export function useMachineStatsBannerVisible({
  threadId,
  environment,
}: ExperimentalThreadContextSegmentInput): boolean {
  const target = useThreadMachineTarget(threadId, environment);
  return target.status === "ready";
}

/** Narrow-pane banner summary chip above the composer. */
export function MachineStatsBannerSummary({
  threadId,
  environment,
  isExpanded,
  onToggle,
  toggleRef,
}: ExperimentalThreadContextSegmentProps) {
  const target = useThreadMachineTarget(threadId, environment);
  const settings = useResolvedSettings();
  const { result } = useHostStats(target, {
    enabled: target.status === "ready",
    refreshIntervalSeconds: settings.refreshIntervalSeconds,
  });

  if (target.status !== "ready") return null;

  let text: string;
  if (target.unavailableLabel || !target.connected) {
    text = `${target.hostName ?? "Machine"} · ${target.unavailableLabel ?? "Offline"}`;
  } else if (result?.status === "ok" && result.stats) {
    text = formatSummaryLine(result.stats, { showTemps: settings.showTemps });
  } else {
    text = target.hostName ?? "Machine";
  }

  return (
    <button
      ref={toggleRef}
      type="button"
      aria-expanded={isExpanded}
      onClick={onToggle}
      className="inline-flex min-w-0 items-center gap-1.5 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
    >
      <Icon name="Activity" className="size-3 shrink-0" />
      <span className="truncate font-mono tabular-nums">{text}</span>
    </button>
  );
}

/** Expanded details drawer under the narrow-pane banner. */
export function MachineStatsBannerDetails({
  threadId,
  environment,
  isExpanded,
  onToggle,
  collapseRef,
}: ExperimentalThreadContextSegmentProps) {
  const target = useThreadMachineTarget(threadId, environment);
  if (!isExpanded || target.status !== "ready") return null;

  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-border bg-card px-2.5 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[11px] font-medium text-foreground">
          {target.hostName ?? "Machine"}
        </span>
        <button
          ref={collapseRef}
          type="button"
          onClick={onToggle}
          className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          Hide
        </button>
      </div>
      <MachineStatsBody target={target} enabled={isExpanded} />
    </div>
  );
}
