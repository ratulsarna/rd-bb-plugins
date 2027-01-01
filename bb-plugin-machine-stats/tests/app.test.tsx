// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { loadPluginApp } from "@get-bb/plugin-sdk/testing/app";
import { DEFAULT_SETTINGS, type MachineStats } from "../contract";
import { MachineStatsList } from "../ui/MachineStatsView";

afterEach(cleanup);

function makeStats(overrides: Partial<MachineStats> = {}): MachineStats {
  return {
    collectedAtMs: Date.now(),
    platform: "linux",
    cpu: {
      percent: 18,
      cores: 16,
      tempC: 52,
      load1m: 0.85,
      load5m: 0.62,
      load15m: 0.48,
    },
    memory: {
      usedBytes: 2.77 * 1024 ** 3,
      totalBytes: 29.2 * 1024 ** 3,
      percent: 9.5,
      unified: false,
      swapUsedBytes: 512 * 1024 ** 2,
      swapTotalBytes: 8 * 1024 ** 3,
    },
    disk: {
      usedBytes: 171 * 1024 ** 3,
      totalBytes: 668 * 1024 ** 3,
      percent: 25.6,
      path: "/home/ratul",
    },
    gpu: {
      name: "NVIDIA GeForce RTX 4080 Laptop GPU",
      percent: 34,
      tempC: 48,
      vramUsedBytes: 1.8 * 1024 ** 3,
      vramTotalBytes: 12 * 1024 ** 3,
      vramPercent: 15,
      powerWatts: 25.4,
      state: "active",
    },
    battery: { percent: 80, charging: false, pluggedIn: true },
    power: { systemWatts: 42.1, chipWatts: 18.2 },
    ...overrides,
  };
}

describe("machine-stats app", () => {
  it("registers the thread context item (card + banner) and Info tab section", async () => {
    const loaded = await loadPluginApp(() => import("../app"));
    expect(loaded.threadContextItems).toHaveLength(1);
    expect(loaded.threadContextItems[0]?.id).toBe("machine-stats");
    expect(loaded.threadContextItems[0]?.card).toBeDefined();
    expect(loaded.threadContextItems[0]?.banner).toBeDefined();
    expect(loaded.threadInfoSections).toHaveLength(1);
    expect(loaded.threadInfoSections[0]?.id).toBe("machine-stats-info");
  });

  it("renders default rows (CPU, Memory, Disk, GPU, VRAM) and hides optional settings by default", () => {
    render(
      <MachineStatsList stats={makeStats()} settings={DEFAULT_SETTINGS} />,
    );
    expect(screen.getByText("CPU")).toBeTruthy();
    expect(screen.getByText("18% · 52°C")).toBeTruthy();
    expect(screen.getByText("Memory")).toBeTruthy();
    expect(screen.getByText("2.77 / 29.2 GB")).toBeTruthy();
    expect(screen.getByText("Disk")).toBeTruthy();
    expect(screen.getByText("171 / 668 GB")).toBeTruthy();
    expect(screen.getByText("GPU")).toBeTruthy();
    expect(screen.getByText("34% · 48°C")).toBeTruthy();
    expect(screen.getByText("VRAM")).toBeTruthy();
    expect(screen.getByText("1.80 / 12.0 GB")).toBeTruthy();

    expect(screen.queryByText("Battery")).toBeNull();
    expect(screen.queryByText("Power")).toBeNull();
    expect(screen.queryByText("Swap")).toBeNull();
    expect(screen.queryByText("Load")).toBeNull();
  });

  it("renders optional rows when enabled in settings", () => {
    render(
      <MachineStatsList
        stats={makeStats()}
        settings={{
          ...DEFAULT_SETTINGS,
          showTemps: false,
          showBattery: true,
          showPower: true,
          showSwap: true,
          showLoad: true,
        }}
      />,
    );
    expect(screen.getByText("18%")).toBeTruthy();
    expect(screen.queryByText("18% · 52°C")).toBeNull();
    expect(screen.getByText("Battery")).toBeTruthy();
    expect(screen.getByText("80% · AC")).toBeTruthy();
    expect(screen.getByText("Power")).toBeTruthy();
    expect(screen.getByText("18.2 W · 42.1 W")).toBeTruthy();
    expect(screen.getByText("Swap")).toBeTruthy();
    expect(screen.getByText("Load")).toBeTruthy();
  });

  it("hides VRAM on unified memory GPUs and renders Sleeping when dGPU is suspended", () => {
    const { rerender } = render(
      <MachineStatsList
        stats={makeStats({
          gpu: {
            name: "NVIDIA GB10",
            percent: 7,
            tempC: 63,
            vramUsedBytes: null,
            vramTotalBytes: null,
            vramPercent: null,
            powerWatts: 6,
            state: "active",
          },
        })}
        settings={DEFAULT_SETTINGS}
      />,
    );
    expect(screen.getByText("GPU")).toBeTruthy();
    expect(screen.getByText("7% · 63°C")).toBeTruthy();
    expect(screen.queryByText("VRAM")).toBeNull();

    rerender(
      <MachineStatsList
        stats={makeStats({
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
        })}
        settings={DEFAULT_SETTINGS}
      />,
    );
    expect(screen.getByText("Sleeping")).toBeTruthy();
    expect(screen.queryByText("VRAM")).toBeNull();
  });
});
